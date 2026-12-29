"""Slow preparation done once after an import, and reading what it wrote.

``derived/`` next to the processed rasters holds:

- ``far_<version>.tif``: an elevation dataset averaged to 50 m cells, aligned to
  multiples of 50 m. ``far_<version>_<epsg>.tif`` is the same in another CRS.
- ``obstacles_<version>_<obstacles key>.tif``: per cell of a detail dataset, the
  highest known obstacle and flags for those of unknown height.

Every name contains the dataset version, so a file is never used for new data.
A calculation never needs these files; without them it prepares the same itself.
"""

from __future__ import annotations

import hashlib
import logging
import math
import os
import shutil
import time
import uuid
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import rasterio
from pyproj import CRS
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.warp import reproject, transform_bounds
from rasterio.windows import Window
from rasterio.windows import transform as window_transform
from shapely.geometry import box
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.engine import ENGINE_VERSION
from app.engine.dsm_builder import _rasterize_obstacles, fetch_obstacles, forest_mask
from app.engine.geo import resolve_crs
from app.models.gis import Dataset

log = logging.getLogger(__name__)

DERIVED = "derived"
FAR_CELL_M = 50.0
BLOCK = 2048
# Cells around a block, so that shapes on its border are drawn as in one piece.
BLOCK_PAD = 2
# Bits of the second band.
VEGETATION_UNKNOWN, BUILDING_UNKNOWN, BUILDING_KNOWN, DENSE_FOREST = 1, 2, 4, 8
_TEMPORARY_MAX_AGE_S = 24 * 3600


# --- names ----------------------------------------------------------------------


@dataclass(frozen=True)
class Index:
    """What the ``datasets`` table says about the data."""

    versions: dict[str, str]  # elevation file name -> version
    obstacles_key: str | None  # None without imported obstacles


def obstacle_key(versions) -> str:
    """One name for the state of all imported ``.pbf`` files."""
    return hashlib.sha256(";".join(sorted(versions)).encode()).hexdigest()[:16]


def load_index(db) -> Index:
    rows = db.execute(select(Dataset.filename, Dataset.kind, Dataset.version)).all()
    obstacles = [row.version for row in rows if row.kind == "obstacles"]
    return Index(
        versions={row.filename: row.version for row in rows if row.kind == "elevation"},
        obstacles_key=obstacle_key(obstacles) if obstacles else None,
    )


def far_path(processed_dir, version: str, epsg: int | None = None) -> Path:
    suffix = "" if epsg is None else f"_{epsg}"
    return Path(processed_dir) / DERIVED / f"far_{version}-{ENGINE_VERSION}{suffix}.tif"


def obstacles_path(processed_dir, version: str, key: str) -> Path:
    return Path(processed_dir) / DERIVED / f"obstacles_{version}-{ENGINE_VERSION}_{key}.tif"


@contextmanager
def _writing(path: Path):
    """A temporary name that becomes ``path`` only when writing succeeded."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{uuid.uuid4().hex}.tmp.tif")
    try:
        yield temporary
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


# --- coarse terrain --------------------------------------------------------------


def fill_far(far: np.ndarray, far_transform, crs: CRS, path: Path) -> None:
    """Fill the missing cells of ``far`` from the raster at ``path``."""
    layer = np.full(far.shape, np.nan, np.float32)
    with rasterio.open(path) as src:
        finer = abs(src.transform.a) < FAR_CELL_M and not resolve_crs(src.crs).is_geographic
        # Given to GDAL, which otherwise guesses it from the sizes of source and
        # destination, so that a window and the whole file would differ.
        scale = abs(src.transform.a) / FAR_CELL_M if finer else 1.0
        reproject(
            source=rasterio.band(src, 1),
            destination=layer,
            src_crs=resolve_crs(src.crs).to_wkt(),
            dst_transform=far_transform,
            dst_crs=crs.to_wkt(),
            dst_nodata=np.nan,
            resampling=Resampling.average if finer else Resampling.bilinear,
            num_threads=os.cpu_count() or 1,
            XSCALE=scale,
            YSCALE=scale,
        )
    np.copyto(far, layer, where=np.isnan(far))


def snap_out(west: float, south: float, east: float, north: float) -> tuple:
    """The bounds, widened to multiples of the far cell."""
    return (
        math.floor(west / FAR_CELL_M) * FAR_CELL_M,
        math.floor(south / FAR_CELL_M) * FAR_CELL_M,
        math.ceil(east / FAR_CELL_M) * FAR_CELL_M,
        math.ceil(north / FAR_CELL_M) * FAR_CELL_M,
    )


def write_far(source: Path, out: Path, crs: CRS | None = None) -> None:
    """Average ``source`` to the far grid, by default in its own CRS."""
    with rasterio.open(source) as src:
        source_crs = resolve_crs(src.crs)
        crs = crs or source_crs
        bounds = src.bounds
        if not crs.equals(source_crs):
            bounds = transform_bounds(source_crs.to_wkt(), crs.to_wkt(), *bounds)
    west, south, east, north = snap_out(*bounds)
    shape = (round((north - south) / FAR_CELL_M), round((east - west) / FAR_CELL_M))
    transform = from_origin(west, north, FAR_CELL_M, FAR_CELL_M)
    data = np.full(shape, np.nan, np.float32)
    fill_far(data, transform, crs, source)
    with _writing(Path(out)) as temporary:
        with rasterio.open(
            temporary, "w", driver="GTiff", height=shape[0], width=shape[1], count=1,
            dtype="float32", crs=crs.to_wkt(), transform=transform, nodata=np.nan,
            tiled=True, blockxsize=512, blockysize=512, compress="zstd", zstd_level=1,
        ) as dst:
            dst.write(data, 1)


def copy_far(far: np.ndarray, far_transform, path: Path) -> None:
    """``fill_far`` from a prepared file: the grids share their cell corners."""
    with rasterio.open(path, num_threads="all_cpus") as src:
        # Position of the window's first cell in the file.
        col = round((far_transform.c - src.transform.c) / FAR_CELL_M)
        row = round((src.transform.f - far_transform.f) / FAR_CELL_M)
        r0, c0 = max(row, 0), max(col, 0)
        r1 = min(row + far.shape[0], src.height)
        c1 = min(col + far.shape[1], src.width)
        if r1 <= r0 or c1 <= c0:
            return
        data = src.read(1, window=Window.from_slices((r0, r1), (c0, c1)))
    part = far[r0 - row:r1 - row, c0 - col:c1 - col]
    np.copyto(part, data, where=np.isnan(part))


def prepared_far(processed_dir: Path, source: Path, version: str, crs: CRS) -> Path | None:
    """The prepared file of ``source`` in ``crs``, or ``None`` to use the source."""
    with rasterio.open(source) as src:
        source_crs = resolve_crs(src.crs)
    if source_crs.equals(crs):
        path = far_path(processed_dir, version)
        return path if path.is_file() else None
    epsg = crs.to_epsg()
    if epsg is None:
        return None
    path = far_path(processed_dir, version, epsg)
    if not path.is_file():
        try:
            write_far(source, path, crs)
        except OSError:
            log.warning("Could not prepare %s", source, exc_info=True)
            return None
    return path


# --- obstacles -------------------------------------------------------------------


def _block_obstacles(db, transform, shape: tuple, crs: CRS) -> tuple[np.ndarray, np.ndarray]:
    """Both bands for the grid of one block."""
    bounds = rasterio.transform.array_bounds(*shape, transform)
    area = box(*transform_bounds(crs.to_wkt(), "EPSG:4326", *bounds, densify_pts=21))
    buildings, forests = fetch_obstacles(db, area)

    def split(frame):
        if frame is None or frame.empty:
            return frame, frame
        known = frame["estimated_height"].notna()
        return frame[known], frame[~known]

    def draw(frame) -> np.ndarray:
        # The default height only marks the cells here, so any value above 0 does.
        return _rasterize_obstacles(frame, transform, shape, crs, 1.0)

    known_buildings, unknown_buildings = split(buildings)
    known_forests, unknown_forests = split(forests)
    building_height = draw(known_buildings)
    known = np.maximum(draw(known_forests), building_height)
    flags = (
        (draw(unknown_forests) > 0) * VEGETATION_UNKNOWN
        | (draw(unknown_buildings) > 0) * BUILDING_UNKNOWN
        | (building_height > 0) * BUILDING_KNOWN
        | forest_mask(forests, transform, shape, crs) * DENSE_FOREST
    )
    return np.minimum(np.rint(known * 10.0), 65535).astype(np.uint16), flags.astype(np.uint16)


def write_obstacles(
    db, elevation: Path, out: Path, *, block: int = BLOCK,
    on_progress: Callable[[int, int], None] = lambda done, total: None,
) -> None:
    """Rasterize all obstacles onto the grid of ``elevation``."""
    with rasterio.open(elevation) as src:
        crs, grid, height, width = resolve_crs(src.crs), src.transform, src.height, src.width
    windows = [
        Window(col, row, min(block, width - col), min(block, height - row))
        for row in range(0, height, block)
        for col in range(0, width, block)
    ]
    with _writing(Path(out)) as temporary:
        with rasterio.open(
            temporary, "w", driver="GTiff", height=height, width=width, count=2, dtype="uint16",
            crs=crs.to_wkt(), transform=grid, tiled=True, blockxsize=512, blockysize=512,
            compress="zstd", zstd_level=1, BIGTIFF="IF_SAFER",
        ) as dst:
            for done, window in enumerate(windows):
                on_progress(done, len(windows))
                padded = Window(
                    window.col_off - BLOCK_PAD, window.row_off - BLOCK_PAD,
                    window.width + 2 * BLOCK_PAD, window.height + 2 * BLOCK_PAD,
                )
                bands = _block_obstacles(
                    db, window_transform(padded, grid),
                    (int(padded.height), int(padded.width)), crs,
                )
                for index, band in enumerate(bands, start=1):
                    inner = band[BLOCK_PAD:-BLOCK_PAD, BLOCK_PAD:-BLOCK_PAD]
                    dst.write(inner, index, window=window)


def read_obstacles(path: Path, elevation: Path, transform, shape: tuple):
    """``(known, flags)`` for a window of ``elevation``, or ``None`` if unusable."""
    try:
        with rasterio.open(elevation) as src:
            grid, size = src.transform, src.shape
        with rasterio.open(path, num_threads="all_cpus") as src:
            if src.shape != size or not src.transform.almost_equals(grid):
                return None
            window = Window(
                round((transform.c - grid.c) / grid.a), round((transform.f - grid.f) / grid.e),
                shape[1], shape[0],
            )
            known, flags = src.read(window=window)
    except OSError:  # deleted meanwhile
        return None
    return known, flags


def compose(
    data: np.ndarray, known: np.ndarray, flags: np.ndarray,
    tree_height: float, building_height: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """``(surface, building mask, dense forest mask)``, as ``build_dsm`` gives them."""
    # The height of unknown obstacles, by the value of the flags.
    unknown = np.array([
        max(
            tree_height if value & VEGETATION_UNKNOWN else 0.0,
            building_height if value & BUILDING_UNKNOWN else 0.0,
        )
        for value in range(2 * DENSE_FOREST)
    ], dtype=np.float32)
    surface = known.astype(np.float32)
    surface /= np.float32(10.0)
    np.maximum(surface, unknown.take(flags), out=surface)
    surface += data.astype(np.float32, copy=False)

    building = BUILDING_KNOWN | (BUILDING_UNKNOWN if building_height > 0 else 0)
    return surface, (flags & building) != 0, (flags & DENSE_FOREST) != 0


# --- after imports and deletions ---------------------------------------------------


def prepare_all(
    engine, processed_dir: Path, on_progress: Callable[[int, str], None] = lambda p, s: None,
) -> dict:
    """Write every file that is missing for the current data."""
    processed_dir = Path(processed_dir)
    with Session(engine) as session:
        index = load_index(session)
        roles = dict(session.execute(
            select(Dataset.filename, Dataset.role).where(Dataset.kind == "elevation")
        ).all())
    names = [name for name in index.versions if (processed_dir / name).is_file()]
    details = [name for name in names if roles.get(name) != "far"]
    steps = len(names) + (len(details) if index.obstacles_key else 0)
    written = done = 0

    for name in names:
        on_progress(100 * done // steps, "Preparing terrain")
        out = far_path(processed_dir, index.versions[name])
        if not out.is_file():
            write_far(processed_dir / name, out)
            written += 1
        done += 1

    for name in details if index.obstacles_key else []:
        out = obstacles_path(processed_dir, index.versions[name], index.obstacles_key)
        if not out.is_file():
            with Session(engine) as session:
                write_obstacles(
                    session, processed_dir / name, out,
                    on_progress=lambda part, total, done=done: on_progress(
                        100 * (done * total + part) // (steps * total), "Preparing obstacles"
                    ),
                )
                if load_index(session) != index:
                    out.unlink(missing_ok=True)  # the data changed meanwhile
                    break
            written += 1
        done += 1
    return {"written": written}


def remove_stale_files(
    processed_dir: Path, cache_dir: Path, versions: set[str], obstacles_key: str | None,
) -> None:
    """Delete derived files and tile folders of data that no longer exists."""
    for path in sorted((Path(processed_dir) / DERIVED).glob("*.tif")):
        if path.name.startswith("."):
            stale = time.time() - path.stat().st_mtime > _TEMPORARY_MAX_AGE_S
        else:
            kind, version, *rest = path.stem.split("_")
            current = version.removesuffix(f"-{ENGINE_VERSION}")
            stale = current == version or current not in versions
            if kind == "obstacles":
                stale = stale or rest != [obstacles_key]
        if stale:
            path.unlink(missing_ok=True)
    if Path(cache_dir).is_dir():
        for folder in Path(cache_dir).iterdir():
            if folder.is_dir() and folder.name not in versions:
                shutil.rmtree(folder, ignore_errors=True)


def remove_stale(engine, processed_dir: Path, cache_dir: Path) -> None:
    with Session(engine) as session:
        index = load_index(session)
    remove_stale_files(processed_dir, cache_dir, set(index.versions.values()), index.obstacles_key)
