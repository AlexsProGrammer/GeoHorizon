"""Which named peaks can be seen from a position."""

from __future__ import annotations

import math

import numpy as np
import shapely
from geoalchemy2.shape import to_shape
from pyproj import Transformer
from sqlalchemy import select, text

from app.engine.horizon import (
    EFFECTIVE_DIAMETER_M,
    convergences,
    empty_result,
    ground_height,
    to_wgs84,
    trace_into,
)
from app.engine.terrain_model import Grid, TerrainModel
from app.models.gis import Dataset

__all__ = ["find_peaks", "load_peaks", "summit_height", "terrain_height"]

MAX_PEAKS = 30
# A position in OSM can lie beside the summit of the elevation model.
SUMMIT_REACH_M = 100.0
# Closer than this, the observer stands on it.
MIN_DISTANCE_M = 150.0
# A peak this little below the skyline in front of it still shows.
TOLERANCE_DEG = 0.1
_M_PER_DEGREE = 111_195.0

_PEAKS = text("""
    SELECT DISTINCT ON (osm_type, osm_id) name, ele, ST_X(geom) AS lng, ST_Y(geom) AS lat
    FROM places
    WHERE kind = 'peak' AND geom && ST_MakeEnvelope(:west, :south, :east, :north, 4326)
""")


def load_peaks(session, lng: float, lat: float, reach_m: float) -> tuple[list[dict], bool]:
    """``(peaks within reach, limited)``: ``limited`` when no OpenStreetMap file
    was imported for part of the circle, so that names can be missing there."""
    north = reach_m / _M_PER_DEGREE
    east = north / max(0.01, math.cos(math.radians(lat)))
    bounds = {"west": lng - east, "south": lat - north, "east": lng + east, "north": lat + north}
    rows = session.execute(_PEAKS, bounds).mappings().all()
    covered = shapely.union_all([
        to_shape(row) for row in
        session.execute(select(Dataset.coverage).where(Dataset.kind == "obstacles")).scalars()
    ])
    circle = shapely.affinity.scale(
        shapely.Point(lng, lat).buffer(1.0), xfact=east, yfact=north, origin=(lng, lat)
    )
    return [dict(row) for row in rows], not covered.covers(circle)


def _highest(grid: Grid, x: float, y: float, reach_m: float) -> float:
    """Highest cell within ``reach_m``, NaN without any."""
    reach = math.ceil(reach_m / grid.cell)
    row = math.floor((grid.y0 - y) / grid.cell)
    col = math.floor((x - grid.x0) / grid.cell)
    rows = slice(max(0, row - reach), max(0, row + reach + 1))
    cols = slice(max(0, col - reach), max(0, col + reach + 1))
    data = grid.data[rows, cols]
    south = grid.y0 - (np.arange(data.shape[0]) + rows.start + 0.5) * grid.cell - y
    east = grid.x0 + (np.arange(data.shape[1]) + cols.start + 0.5) * grid.cell - x
    near = data[(south[:, None] ** 2 + east[None, :] ** 2 <= reach_m**2) & ~np.isnan(data)]
    return float(near.max()) if near.size else math.nan


def summit_height(model: TerrainModel, x: float, y: float) -> float:
    """The highest ground around a summit: the fine grid, else the coarse one."""
    height = _highest(model.terrain, x, y, SUMMIT_REACH_M)
    return _highest(model.far, x, y, SUMMIT_REACH_M) if math.isnan(height) else height


def terrain_height(model: TerrainModel, x: float, y: float) -> float:
    """The ground at ``(x, y)``: the fine grid, else the coarse one."""
    height = ground_height(model.terrain, x, y)
    return ground_height(model.far, x, y) if math.isnan(height) else height


def find_peaks(model: TerrainModel, x: float, y: float, eye_height: float, peaks: list[dict],
               horizon_m: float, *, limit: int = MAX_PEAKS) -> list[dict]:
    """The peaks within ``horizon_m`` of the observer at ``(x, y)``, visible ones first.

    ``visible`` is whether the summit rises above everything *in front of it*, or
    ``None`` where the data ends before the peak.
    """
    if not peaks:
        return []
    ground = ground_height(model.terrain, x, y)
    eye = ground + eye_height
    lng, lat = to_wgs84(model.crs, x, y)
    convergence = float(convergences(model.crs, lng, lat))
    to_model = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    px, py = to_model.transform([p["lng"] for p in peaks], [p["lat"] for p in peaks])
    out = empty_result(1)

    found = []
    for peak, tx, ty in zip(peaks, px, py):
        distance = math.hypot(tx - x, ty - y)
        if not MIN_DISTANCE_M <= distance <= horizon_m:
            continue
        height = summit_height(model, tx, ty)
        if math.isnan(height):
            height = peak["ele"]
        if height is None:
            continue
        grid_az = math.atan2(tx - x, ty - y)
        angle = math.degrees(math.atan(
            (height - distance**2 / EFFECTIVE_DIAMETER_M - eye) / distance
        ))
        # Not the summit itself, which would hide its own top.
        before = distance - SUMMIT_REACH_M
        trace_into(model, x, y, eye, np.array([grid_az]), before, before, out)
        in_front = out.angle_deg[0]
        if in_front > angle + TOLERANCE_DEG:
            visible = False
        elif out.checked_m[0] < before:
            visible = None
        else:
            visible = True
        margin = 0.0 if math.isnan(in_front) else angle - in_front
        found.append((margin, {
            "name": peak["name"],
            "height_m": round(peak["ele"] if peak["ele"] is not None else height),
            "lng": round(peak["lng"], 6),
            "lat": round(peak["lat"], 6),
            "azimuth": round((math.degrees(grid_az) + convergence) % 360.0, 1) % 360.0,
            "distance_km": round(distance / 1000.0, 2),
            "angle_deg": round(angle, 3),
            "visible": visible,
        }))
    order = {True: 0, None: 1, False: 2}
    found.sort(key=lambda item: (order[item[1]["visible"]], -item[0], item[1]["distance_km"]))
    return [entry for _, entry in found[:limit]]
