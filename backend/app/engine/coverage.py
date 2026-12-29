"""Where obstacle data is missing."""

from __future__ import annotations

import shapely
from geoalchemy2.shape import to_shape
from pyproj import Transformer
from shapely.ops import transform as shp_transform
from sqlalchemy import select

from app.engine.geo import resolve_crs

from app.models.gis import Dataset

MESSAGES = {
    "NO_OBSTACLE_DATA": "No buildings or forests are imported for this area.",
    "PARTIAL_OBSTACLE_DATA": "Buildings and forests are imported for only part of this area.",
}


def coverage_warnings(session, area) -> list[dict]:
    """Warnings for ``area``, a shapely geometry in WGS84."""
    rows = session.execute(select(Dataset.coverage).where(Dataset.kind == "obstacles")).scalars()
    covered = shapely.union_all([to_shape(row) for row in rows])
    if not covered.intersects(area):
        code = "NO_OBSTACLE_DATA"
    elif not covered.covers(area):
        code = "PARTIAL_OBSTACLE_DATA"
    else:
        return []
    return [{"code": code, "message": MESSAGES[code]}]


# Less than this share of an area counts as missing.
COVERED_ENOUGH = 0.9
SURFACE_MAX_CELL_M = 5.0
# A surface model lies this much above the ground on average, unless it is wrong.
SURFACE_OFFSET_M = (-1.0, 40.0)


def data_warnings(datasets, horizon_km: float) -> list[dict]:
    """What is missing around each detailed elevation file, for the data manager."""
    shapes = [(row, to_shape(row.coverage)) for row in datasets]
    obstacles = shapely.union_all([area for row, area in shapes if row.kind == "obstacles"])
    elevation = shapely.union_all([area for row, area in shapes if row.kind == "elevation"])
    warnings = []
    for row, area in shapes:
        offset = (row.stats or {}).get("height_offset_m") if row.kind == "surface" else None
        if offset is not None and not SURFACE_OFFSET_M[0] <= offset <= SURFACE_OFFSET_M[1]:
            warnings.append({
                "code": "SURFACE_HEIGHTS_SUSPECT",
                "message": (
                    f"{row.filename} lies {offset:.0f} m above the ground on average. "
                    "It may be the wrong file or use another height system."
                ),
                "params": {"filename": row.filename, "offset_m": offset},
            })
        if row.kind != "elevation" or row.role == "far":
            continue
        share = area.intersection(obstacles).area / area.area
        if share < COVERED_ENOUGH:
            percent = int(share * 100)
            warnings.append({
                "code": "PARTLY_WITHOUT_OBSTACLES",
                "message": f"Buildings and forests cover {percent}% of {row.filename}.",
                "params": {"filename": row.filename, "percent": percent},
            })
        to_metres = Transformer.from_crs("EPSG:4326", resolve_crs(row.crs), always_xy=True)
        reach = shp_transform(to_metres.transform, area).buffer(horizon_km * 1000.0)
        # Densified, so that long edges stay where they are after reprojection.
        known = shp_transform(to_metres.transform, shapely.segmentize(elevation, 0.05))
        share = reach.intersection(shapely.make_valid(known)).area / reach.area
        if share < COVERED_ENOUGH:
            percent = int(share * 100)
            warnings.append({
                "code": "NO_FAR_TERRAIN",
                "message": (
                    f"Elevation data covers {percent}% of the {horizon_km:g} km around "
                    f"{row.filename}."
                ),
                "params": {
                    "filename": row.filename, "percent": percent, "horizon_km": horizon_km,
                },
            })
    return warnings
