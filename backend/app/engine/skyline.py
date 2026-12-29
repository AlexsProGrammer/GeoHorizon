"""The 360° skyline of one position: its stored form, and rating it for a view.

A skyline has ``RAYS`` rays; ray ``k`` points to true azimuth ``k * STEP_DEG``.
The layers of many positions are arrays of shape (positions, ``RAYS``).
"""

from __future__ import annotations

import math

import numpy as np

from app.engine.horizon import HorizonResult
from app.engine.scoring import MIN_CHECKED_M, score_directions, summarize
from app.engine.terrain_model import TerrainModel

STEP_DEG = 2.0
RAYS = 180
AZIMUTHS = np.arange(RAYS) * STEP_DEG

LAYERS = {
    "angle": "int16",  # horizon angle in 0.01°, see ``encode_angle``
    "blocker": "uint16",  # distance to the highest point, in 10 m
    "kind": "uint8",  # what the highest point is
    "checked": "uint16",  # checked distance, in 10 m
    "farthest": "uint16",  # farthest visible ground, in 10 m
    "visible": "uint16",  # visible ground of this sector, in 0.001 km²
}
DTYPES = {name: np.dtype(kind).newbyteorder("<") for name, kind in LAYERS.items()}

NOTHING, TERRAIN, VEGETATION, BUILDING = 0, 1, 2, 3
# Added to the angle where the data ends too early.
EARLY = 20_000
NO_ANGLE = -32768
_EARLY_FROM = 10_000  # angles are within ±9,000
# A surface this far above the ground is an obstacle.
OBSTACLE_M = 0.5
_SECTOR_KM2 = math.radians(STEP_DEG) / 1e6  # from m² per radian


def empty_layers(positions: int) -> dict[str, np.ndarray]:
    """Layers of positions without any data."""
    layers = {name: np.zeros((positions, RAYS), dtype) for name, dtype in DTYPES.items()}
    layers["angle"][:] = NO_ANGLE
    return layers


def encode_angle(angle_deg: np.ndarray, early: np.ndarray) -> np.ndarray:
    missing = np.isnan(angle_deg)
    raw = np.rint(np.where(missing, 0.0, angle_deg) * 100.0) + np.where(early, EARLY, 0)
    return np.where(missing, NO_ANGLE, raw).astype(DTYPES["angle"])


def decode_angle(raw: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """``(angle_deg, early)``; the angle is NaN where there is no data at all."""
    early = raw > _EARLY_FROM
    angle = (raw.astype(float) - np.where(early, EARLY, 0)) / 100.0
    missing = raw == NO_ANGLE
    angle[missing] = np.nan
    return angle, early | missing


def _units(values: np.ndarray, unit: float) -> np.ndarray:
    return np.minimum(np.rint(values / unit), 65535)


def kinds(model: TerrainModel, x: float, y: float, grid_az_rad: np.ndarray,
           result: HorizonResult) -> np.ndarray:
    """What the highest point of each ray is. Only the near grid has obstacles."""
    near = model.surface
    col = (x + np.sin(grid_az_rad) * result.blocker_m - near.x0) / near.cell - 0.5
    row = (near.y0 - y - np.cos(grid_az_rad) * result.blocker_m) / near.cell - 0.5
    r, c = np.floor(row).astype(int), np.floor(col).astype(int)
    inside = (r >= 0) & (c >= 0) & (r + 1 < near.data.shape[0]) & (c + 1 < near.data.shape[1])
    r, c = np.where(inside, r, 0), np.where(inside, c, 0)
    fr, fc = row - r, col - c

    height = 0.0
    building = False
    for dr, dc, weight in (
        (0, 0, (1 - fr) * (1 - fc)), (0, 1, (1 - fr) * fc),
        (1, 0, fr * (1 - fc)), (1, 1, fr * fc),
    ):
        cells = (r + dr, c + dc)
        height = height + weight * (near.data[cells] - model.terrain.data[cells])
        building = building | model.building_mask[cells]

    kind = np.where(np.isnan(result.angle_deg), NOTHING, TERRAIN)
    obstacle = inside & (kind == TERRAIN) & (height > OBSTACLE_M)
    kind[obstacle] = np.where(building, BUILDING, VEGETATION)[obstacle]
    return kind


def encode(layers: dict, row: int, model: TerrainModel, x: float, y: float,
           grid_az_rad: np.ndarray, result: HorizonResult, horizon_m: float) -> None:
    """Store the traced ``result`` of the position ``(x, y)`` as one row."""
    early = result.checked_m < min(MIN_CHECKED_M, horizon_m)
    layers["angle"][row] = encode_angle(result.angle_deg, early)
    layers["blocker"][row] = _units(result.blocker_m, 10.0)
    layers["kind"][row] = kinds(model, x, y, grid_az_rad, result)
    layers["checked"][row] = _units(result.checked_m, 10.0)
    layers["farthest"][row] = _units(result.view_m, 10.0)
    layers["visible"][row] = _units(result.visible_m * _SECTOR_KM2, 0.001)


def view_rays(azimuth: float, fov: float, step: float = STEP_DEG) -> np.ndarray:
    """The rays inside a view, clockwise from its left edge.

    Ray ``k`` points to ``k * step`` degrees.
    """
    rays = round(360.0 / step)
    if fov >= 360.0:
        return np.arange(rays)
    first = math.ceil((azimuth - fov / 2.0) / step - 1e-9)
    last = math.floor((azimuth + fov / 2.0) / step + 1e-9)
    return np.arange(first, last + 1) % rays


def rate(row: dict, azimuth: float, fov: float, target_altitude_deg: float,
         horizon_m: float) -> dict:
    """The result fields of one stored position (``summarize``) for a view."""
    index = view_rays(azimuth, fov)
    angle, early = decode_angle(row["angle"][index])
    result = HorizonResult(
        angle_deg=angle,
        blocker_m=row["blocker"][index] * 10.0,
        checked_m=row["checked"][index] * 10.0,
        view_m=row["farthest"][index] * 10.0,
        visible_m=row["visible"][index] * 0.001 / _SECTOR_KM2,
    )
    scored = score_directions(angle, early, target_altitude_deg)
    return summarize(AZIMUTHS[index], result, target_altitude_deg, horizon_m, scored)
