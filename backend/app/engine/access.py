"""Which positions a person can actually stand on and reach."""

from __future__ import annotations

from dataclasses import dataclass

import geopandas as gpd
import numpy as np
import shapely
from geoalchemy2.shape import to_shape
from pyproj import CRS
from sqlalchemy import select

from app.engine.terrain_model import Grid, TerrainModel
from app.models.gis import Dataset

__all__ = ["Access", "filter_positions", "load_access", "PATH_SEARCH_M"]

# Path distances are measured up to this; farther ones are unknown.
PATH_SEARCH_M = 1000.0
# About 1.5 km, more than the path search distance.
QUERY_MARGIN_DEG = 0.02

MESSAGE = (
    "Paths and water are missing for some or all of this area. "
    "Import the OpenStreetMap file again to add them."
)


@dataclass(frozen=True)
class Access:
    """Ways and water around the search area, in the CRS of the terrain."""

    ways: np.ndarray  # line geometries
    water: np.ndarray  # polygon geometries
    has_data: bool  # ways and water are imported for at least part of the area
    warnings: list[dict]


def _geometries(session, table: str, wkt: str, crs: CRS) -> np.ndarray:
    frame = gpd.read_postgis(
        f"SELECT ST_AsHexEWKB(geom) AS geom FROM {table} "
        "WHERE ST_Intersects(geom, ST_GeomFromText(%(wkt)s, 4326))",
        session.get_bind(), geom_col="geom", crs="EPSG:4326", params={"wkt": wkt},
    )
    if frame.empty:
        return np.empty(0, dtype=object)
    return np.asarray(frame.geometry.to_crs(crs).values, dtype=object)


def load_access(session, area_4326, crs: CRS) -> Access:
    """Read ways and water around ``area_4326`` (shapely, WGS84)."""
    rows = session.execute(
        select(Dataset.coverage, Dataset.stats).where(Dataset.kind == "obstacles")
    ).all()
    # Files imported before 0.4.0 have no ways and no water.
    covered = shapely.union_all(
        [to_shape(coverage) for coverage, stats in rows if "way" in (stats or {}).get("counts", {})]
    )
    warnings = [] if covered.covers(area_4326) else [{"code": "NO_PATH_DATA", "message": MESSAGE}]
    wkt = shapely.box(*area_4326.bounds).buffer(QUERY_MARGIN_DEG).wkt
    return Access(
        ways=_geometries(session, "ways", wkt, crs),
        water=_geometries(session, "water", wkt, crs),
        has_data=covered.intersects(area_4326),
        warnings=warnings,
    )


def _in_mask(grid: Grid, mask: np.ndarray | None, xy: np.ndarray) -> np.ndarray:
    """Whether the cell of each position is set."""
    inside = np.zeros(len(xy), dtype=bool)
    if mask is None:
        return inside
    row = np.floor((grid.y0 - xy[:, 1]) / grid.cell).astype(int)
    col = np.floor((xy[:, 0] - grid.x0) / grid.cell).astype(int)
    on_grid = (row >= 0) & (row < mask.shape[0]) & (col >= 0) & (col < mask.shape[1])
    inside[on_grid] = mask[row[on_grid], col[on_grid]]
    return inside


def path_distances(ways: np.ndarray, xy: np.ndarray) -> np.ndarray:
    """Distance in metres to the nearest way, NaN beyond ``PATH_SEARCH_M``."""
    distance = np.full(len(xy), np.nan)
    if len(ways) and len(xy):
        (positions, _), found = shapely.STRtree(ways).query_nearest(
            shapely.points(xy), max_distance=PATH_SEARCH_M,
            return_distance=True, all_matches=False,
        )
        distance[positions] = found
    return distance


def filter_positions(
    model: TerrainModel,
    points: list[tuple],
    access: Access,
    *,
    skip_buildings_water: bool,
    skip_dense_forest: bool,
    max_path_distance_m: float | None,
) -> tuple[list[tuple], np.ndarray, dict]:
    """``(kept points, their path distances, number skipped per reason)``.

    A position counts for the first reason that applies. The path limit is
    ignored where no ways are imported, as it would remove every position.
    """
    xy = np.asarray(points, dtype=float).reshape(-1, 2)
    keep = np.ones(len(xy), dtype=bool)
    skipped = {}

    def skip(reason: str, which: np.ndarray) -> None:
        skipped[reason] = int(np.count_nonzero(which & keep))
        keep[which] = False

    if skip_buildings_water:
        skip("buildings", _in_mask(model.surface, model.building_mask, xy))
        wet = np.zeros(len(xy), dtype=bool)
        if len(access.water) and len(xy):
            wet[shapely.STRtree(access.water).query(shapely.points(xy), predicate="intersects")[0]] = True
        skip("water", wet)
    if skip_dense_forest:
        skip("forest", _in_mask(model.surface, model.forest_mask, xy))

    distance = path_distances(access.ways, xy)
    if max_path_distance_m is not None and access.has_data:
        skip("path", ~(distance <= max_path_distance_m))  # NaN is too far

    return [p for p, kept in zip(points, keep) if kept], distance[keep], skipped
