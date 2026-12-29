"""The elevation grids one analysis works on: detailed near, coarse far."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

import numpy as np
import rasterio
from pyproj import CRS, Transformer
from rasterio.transform import from_origin
from shapely.geometry import box
from shapely.ops import transform as shp_transform
from sqlalchemy import select

from app.core.settings import PROCESSED_DIR
from app.engine import prepared
from app.engine.coverage import coverage_warnings
from app.engine.dsm_builder import (
    build_dsm,
    crop_dem_window,
    fetch_obstacles,
    forest_mask,
)
from app.engine.geo import DatasetError, resolve_crs
from app.engine.prepared import FAR_CELL_M
from app.models.gis import Dataset

# A 30 m tree at this distance covers 0.11 degrees; farther obstacles are ignored.
NEAR_MARGIN_M = 15_000.0


@dataclass(frozen=True)
class Grid:
    data: np.ndarray  # float32, NaN = missing
    x0: float  # west edge
    y0: float  # north edge
    cell: float  # metres, square cells

    def __post_init__(self):
        # One array layout and float type, so each kernel is compiled only once.
        object.__setattr__(self, "data", np.ascontiguousarray(self.data, dtype=np.float32))
        for name in ("x0", "y0", "cell"):
            object.__setattr__(self, name, float(getattr(self, name)))


@dataclass(frozen=True)
class TerrainModel:
    terrain: Grid  # bare ground, near
    surface: Grid  # ground + obstacles, near
    building_mask: np.ndarray
    far: Grid  # bare ground, coarse
    crs: CRS
    warnings: list[dict]
    forest_mask: np.ndarray | None = None  # dense forest on the near grid


def _grid(data: np.ndarray, transform) -> Grid:
    rotated = transform.b or transform.d
    if rotated or transform.e >= 0 or not math.isclose(transform.a, -transform.e, rel_tol=1e-6):
        raise DatasetError("The elevation data must be north-up with square cells. Import it again.")
    return Grid(data=data, x0=transform.c, y0=transform.f, cell=transform.a)


def _surface(db, data, transform, crs, area_4326, tree_height, building_height):
    """``(surface, building mask, dense forest mask)`` from the database."""
    buildings, forests = fetch_obstacles(db, area_4326)
    surface, building_mask = build_dsm(
        data, transform, buildings, forests, crs=crs,
        tree_height=tree_height, building_height=building_height,
    )
    return surface, building_mask, forest_mask(forests, transform, data.shape, crs)


def build_terrain_model(
    db,
    dataset: str,
    area_4326,
    horizon_km: float,
    tree_height: float,
    building_height: float,
    *,
    processed_dir: Path = PROCESSED_DIR,
    checkpoint: Callable[[], None] = lambda: None,
) -> TerrainModel:
    """Load the grids for observers inside ``area_4326`` (shapely, WGS84).

    ``dataset`` is the file name of the detailed elevation raster. Datasets
    imported with the role ``far`` extend the horizon beyond it. ``checkpoint``
    runs between the loading steps and may raise to abort.
    """
    path = Path(processed_dir) / dataset
    if Path(dataset).name != dataset or not path.is_file():
        raise DatasetError(f"Unknown elevation dataset: {dataset}")
    with rasterio.open(path) as src:
        crs = resolve_crs(src.crs)

    to_dem = Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    minx, miny, maxx, maxy = shp_transform(to_dem.transform, area_4326).bounds

    def around(margin: float) -> tuple:
        return (minx - margin, miny - margin, maxx + margin, maxy + margin)

    data, transform, _ = crop_dem_window(str(path), around(NEAR_MARGIN_M))
    terrain = _grid(data, transform)
    checkpoint()

    # Only needed to find prepared files; there are none without the folder.
    processed_dir = Path(processed_dir)
    index = prepared.load_index(db) if (processed_dir / prepared.DERIVED).is_dir() else None
    version = index.versions.get(dataset) if index else None

    obstacles = None
    if version and index.obstacles_key:
        file = prepared.obstacles_path(processed_dir, version, index.obstacles_key)
        if file.is_file():
            obstacles = prepared.read_obstacles(file, path, transform, data.shape)
    if obstacles is not None:
        surface, building_mask, dense = prepared.compose(
            data, *obstacles, tree_height, building_height
        )
    else:
        to_wgs84 = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        near_area = shp_transform(to_wgs84.transform, box(*around(NEAR_MARGIN_M)))
        surface, building_mask, dense = _surface(
            db, data, transform, crs, near_area, tree_height, building_height
        )
    checkpoint()

    west, south, east, north = prepared.snap_out(*around(horizon_km * 1000.0))
    shape = (round((north - south) / FAR_CELL_M), round((east - west) / FAR_CELL_M))
    far_transform = from_origin(west, north, FAR_CELL_M, FAR_CELL_M)
    far = np.full(shape, np.nan, np.float32)
    far_names = db.execute(
        select(Dataset.filename)
        .where(Dataset.kind == "elevation", Dataset.role == "far")
        .order_by(Dataset.cell_size_m)
    ).scalars()
    for name in [*far_names, dataset]:
        checkpoint()
        source = processed_dir / name
        if not source.is_file():
            continue
        known = index.versions.get(name) if index else None
        ready = prepared.prepared_far(processed_dir, source, known, crs) if known else None
        if ready is not None:
            prepared.copy_far(far, far_transform, ready)
        else:
            prepared.fill_far(far, far_transform, crs, source)

    return TerrainModel(
        terrain=terrain,
        surface=Grid(data=surface, x0=terrain.x0, y0=terrain.y0, cell=terrain.cell),
        building_mask=building_mask,
        far=Grid(data=far, x0=west, y0=north, cell=FAR_CELL_M),
        crs=crs,
        warnings=coverage_warnings(db, area_4326),
        forest_mask=dense,
    )
