"""Import an elevation raster as a clean COG.

The output is float32, in metres, in a projected CRS, with every missing cell
set to -9999. Data is processed in blocks, so large files fit in memory.
"""

from __future__ import annotations

import math
import os
import re
import tempfile
from pathlib import Path
from typing import Callable

import numpy as np
import rasterio
import shapely
from pyproj import CRS, Transformer
from rasterio import features
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject
from rasterio.windows import Window
from rio_cogeo.cogeo import cog_translate
from rio_cogeo.profiles import cog_profiles
from shapely.geometry import MultiPolygon, shape
from shapely.ops import transform as shp_transform
from sqlalchemy import select

from app.engine.coverage import SURFACE_MAX_CELL_M
from app.models.gis import Dataset, upsert_dataset

NODATA = -9999.0
MIN_ELEVATION_M = -500.0
MAX_ELEVATION_M = 9000.0
DETAIL_MAX_CELL_M = 20.0
BLOCK = 1024
COVERAGE_MAX_PIXELS = 1024
# "dom" or "dsm" as a word of its own, so not in "freedom".
SURFACE_NAME = re.compile(r"(?<![a-z])(dom|dsm)(?![a-z])", re.IGNORECASE)


def named_like_surface(name: str) -> bool:
    return SURFACE_NAME.search(Path(name).stem) is not None


def surface_offset(surface: Path, grounds: list[Path]) -> float | None:
    """Median of surface minus ground in metres, ``None`` without common cells.

    Trees and roofs are a smaller part of most areas, so a large value means
    another height system or the wrong file.
    """
    with rasterio.open(surface) as src:
        scale = max(1.0, max(src.height, src.width) / COVERAGE_MAX_PIXELS)
        shape = (round(src.height / scale), round(src.width / scale))
        data = src.read(1, out_shape=shape, resampling=Resampling.nearest).astype(np.float32)
        data[data == NODATA] = np.nan
        transform = src.transform * Affine.scale(src.width / shape[1], src.height / shape[0])
        crs = CRS.from_user_input(src.crs)
    ground = np.full(shape, np.nan, np.float32)
    for path in grounds:
        layer = np.full(shape, np.nan, np.float32)
        with rasterio.open(path) as src:
            reproject(
                source=rasterio.band(src, 1), destination=layer, dst_transform=transform,
                dst_crs=crs.to_wkt(), dst_nodata=np.nan, resampling=Resampling.nearest,
            )
        np.copyto(ground, layer, where=np.isnan(ground))
    difference = data - ground
    difference = difference[np.isfinite(difference)]
    return float(np.median(difference)) if difference.size else None


def _blocks(height: int, width: int):
    for row in range(0, height, BLOCK):
        for col in range(0, width, BLOCK):
            yield Window(col, row, min(BLOCK, width - col), min(BLOCK, height - row))


def _source_crs(src, requested: str | None) -> CRS:
    if src.crs:
        return CRS.from_user_input(src.crs)
    if not requested:
        raise ValueError("The file has no coordinate system. Pass 'crs', e.g. EPSG:25832.")
    return CRS.from_user_input(requested)


def _check_metres(crs: CRS) -> None:
    unit = crs.axis_info[0].unit_name
    if unit not in ("metre", "meter"):
        raise ValueError(f"The coordinate system uses '{unit}', not metres.")


def _check_grid(transform: Affine) -> None:
    """The ray kernels need north-up rasters with square cells."""
    if transform.b or transform.d or transform.e >= 0:
        raise ValueError("The raster is rotated or not north-up.")
    if not math.isclose(transform.a, -transform.e, rel_tol=1e-6):
        raise ValueError(f"The cells are not square: {transform.a} x {-transform.e} m.")


def _missing(data: np.ndarray, declared: list[float]) -> np.ndarray:
    missing = ~np.isfinite(data) | (data == NODATA)
    missing |= (data < MIN_ELEVATION_M) | (data > MAX_ELEVATION_M)
    for value in declared:
        missing |= data == np.float32(value)
    return missing


def _zeros_are_filler(src, declared: list[float]) -> bool:
    """Unmarked zeros: common (> 1%) while the lowest real ground is above 10 m."""
    if declared:
        return False
    zeros = 0
    edges = np.arange(MIN_ELEVATION_M, MAX_ELEVATION_M + 1.0)
    histogram = np.zeros(edges.size - 1, dtype=np.int64)
    for window in _blocks(src.height, src.width):
        data = src.read(1, window=window).astype(np.float32)
        valid = data[~_missing(data, declared)]
        zeros += int(np.count_nonzero(valid == 0))
        histogram += np.histogram(valid[valid != 0], bins=edges)[0]
    total = int(histogram.sum())
    if zeros <= 0.01 * src.height * src.width or total == 0:
        return False
    first_percentile = edges[np.searchsorted(np.cumsum(histogram), 0.01 * total)]
    return bool(first_percentile > 10.0)


def _write_clean(src, crs: CRS, declared: list[float], zeros_missing: bool, path: Path) -> None:
    profile = dict(
        driver="GTiff", height=src.height, width=src.width, count=1, dtype="float32",
        crs=crs.to_wkt(), transform=src.transform, nodata=NODATA,
        tiled=True, blockxsize=512, blockysize=512, compress="deflate", BIGTIFF="IF_SAFER",
    )
    with rasterio.open(path, "w", **profile) as dst:
        for window in _blocks(src.height, src.width):
            data = src.read(1, window=window).astype(np.float32)
            missing = _missing(data, declared)
            if zeros_missing:
                missing |= data == 0
            data[missing] = NODATA
            dst.write(data, 1, window=window)


def _utm_for(src) -> CRS:
    bounds = src.bounds
    lng, lat = Transformer.from_crs(src.crs, "EPSG:4326", always_xy=True).transform(
        (bounds.left + bounds.right) / 2, (bounds.bottom + bounds.top) / 2
    )
    zone = int((lng + 180) // 6) % 60 + 1
    return CRS.from_epsg((32600 if lat >= 0 else 32700) + zone)


def _translate(src, out_path: Path) -> None:
    profile = cog_profiles.get("deflate")
    profile.update(BIGTIFF="IF_SAFER")
    cog_translate(
        src, str(out_path), profile,
        overview_resampling="average", dtype="float32", nodata=NODATA,
        in_memory=False, quiet=True, config={"GDAL_NUM_THREADS": "ALL_CPUS"},
    )


def valid_outline(path: Path) -> tuple[MultiPolygon, float]:
    """Outline of the valid cells in WGS84 and the valid share, from an overview."""
    with rasterio.open(path) as src:
        scale = max(1.0, max(src.height, src.width) / COVERAGE_MAX_PIXELS)
        rows, cols = round(src.height / scale), round(src.width / scale)
        data = src.read(1, out_shape=(rows, cols), resampling=Resampling.nearest)
        transform = src.transform * Affine.scale(src.width / cols, src.height / rows)
        crs = CRS.from_user_input(src.crs)

    valid = data != NODATA
    if not valid.any():
        raise ValueError("The file contains no valid elevation values.")
    polygons = [
        shape(geometry)
        for geometry, _ in features.shapes(valid.astype(np.uint8), mask=valid, transform=transform)
    ]
    outline = shapely.union_all(polygons).simplify(abs(transform.a) * 1.5)
    to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    outline = shapely.make_valid(shp_transform(to_wgs84.transform, outline))
    parts = [g for g in getattr(outline, "geoms", [outline]) if g.geom_type == "Polygon"]
    return MultiPolygon(parts), float(valid.mean())


def output_name(path: Path) -> str:
    """``area.tif`` and ``area.vrt`` must not overwrite each other."""
    kind = "_vrt" if path.suffix.lower() == ".vrt" else ""
    return f"{path.stem}{kind}_cog.tif"


def _check_surface(engine, cog: Path, cell: float, out_dir: Path, name: str) -> float:
    if cell > SURFACE_MAX_CELL_M:
        raise ValueError(
            f"A surface model needs cells of at most {SURFACE_MAX_CELL_M:g} m, "
            f"these are {cell:g} m."
        )
    with engine.connect() as conn:
        names = conn.execute(
            select(Dataset.filename).where(
                Dataset.kind == "elevation", Dataset.role == "detail", Dataset.filename != name
            )
        ).scalars().all()
    grounds = [out_dir / n for n in names if (out_dir / n).is_file()]
    offset = surface_offset(cog, grounds)
    if offset is None:
        raise ValueError(
            "The surface model does not overlap any detailed elevation data. Import that first."
        )
    return round(offset, 2)


def import_elevation(
    engine,
    path: Path,
    out_dir: Path,
    crs: str | None = None,
    nodata: float | None = None,
    role: str | None = None,
    on_progress: Callable[[int, str], None] = lambda progress, step: None,
) -> dict:
    """Write ``<name>_cog.tif`` (see ``output_name``) and register it. The old file survives a failure.

    ``nodata`` marks an extra missing value. Giving it also keeps zeros, which
    is what coastal data needs.
    """
    path = Path(path)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / output_name(path)

    with tempfile.TemporaryDirectory(prefix=".import-", dir=out_dir) as tmp:
        clean, cog = Path(tmp) / "clean.tif", Path(tmp) / "cog.tif"
        on_progress(5, "Reading elevation values")

        with rasterio.open(path) as src:
            source_crs = _source_crs(src, crs)
            if not source_crs.is_geographic:
                _check_metres(source_crs)
            declared = [v for v in (src.nodata, nodata) if v is not None]
            zeros_missing = _zeros_are_filler(src, declared)
            _write_clean(src, source_crs, declared, zeros_missing, clean)

        on_progress(40, "Writing the optimised file")
        with rasterio.open(clean) as src:
            if source_crs.is_geographic:
                with WarpedVRT(
                    src, crs=_utm_for(src).to_wkt(), resampling=Resampling.bilinear,
                    src_nodata=NODATA, nodata=NODATA,
                ) as warped:
                    _translate(warped, cog)
            else:
                _translate(src, cog)

        with rasterio.open(cog) as src:
            _check_grid(src.transform)
            cell = float(abs(src.transform.a))
            out_crs = CRS.from_user_input(src.crs)
        _check_metres(out_crs)
        on_progress(85, "Measuring the coverage")
        coverage, valid_fraction = valid_outline(cog)

        if role is None:
            if named_like_surface(path.name):
                role = "surface"
            else:
                role = "detail" if cell < DETAIL_MAX_CELL_M else "far"
        epsg = out_crs.to_epsg()
        stats = {
            "valid_fraction": round(valid_fraction, 4),
            "zeros_treated_as_missing": zeros_missing,
            "source_file": path.name,
        }
        # A surface model is its own kind: it is never calculated on.
        kind = "surface" if role == "surface" else "elevation"
        if kind == "surface":
            on_progress(90, "Comparing with the ground")
            stats["height_offset_m"] = _check_surface(engine, cog, cell, out_dir, out_path.name)
        with engine.begin() as conn:
            upsert_dataset(
                conn,
                filename=out_path.name,
                kind=kind,
                role=role,
                crs=f"EPSG:{epsg}" if epsg else out_crs.to_wkt(),
                cell_size_m=cell,
                coverage=coverage,
                stats=stats,
            )
            os.replace(cog, out_path)

    return {"status": "success", "output": str(out_path), "role": role, **stats}
