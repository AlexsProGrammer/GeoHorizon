"""The result for a single observer: the horizon all around, and optional map dots."""

from __future__ import annotations

import math
from typing import Mapping

import numpy as np
from pyproj import Transformer

from app.core import settings
from app.engine.horizon import (
    BLOCKED,
    CLEAR,
    GRAZING,
    HorizonResult,
    ground_height,
    horizon_for_observer,
    profile_states,
    to_grid_azimuth,
    to_wgs84,
    view_azimuths,
)
from app.engine.prepared import BUILDING_UNKNOWN, VEGETATION_UNKNOWN
from app.engine.scoring import horizon_warnings, score_azimuths, summarize
from app.engine.skyline import BUILDING, OBSTACLE_M, VEGETATION, kinds, view_rays
from app.engine.terrain_model import Grid, TerrainModel

__all__ = ["point_view", "ring_rays"]

RAY_STEP_DEG = 0.5
DEFAULT_SPACING_M = 25.0
# Ground within this distance is what "above the surroundings" compares with.
RELIEF_M = 1000.0
STATE_NAMES = {CLEAR: "clear", GRAZING: "grazing", BLOCKED: "blocked"}


def ring_rays(rays: int, distance_m: float, spacing_m: float, full_circle: bool) -> np.ndarray:
    """Which rays get a dot on the ring at ``distance_m``."""
    stride = max(1, math.ceil(spacing_m / (distance_m * math.radians(RAY_STEP_DEG))))
    if not full_circle:
        return np.arange(0, rays, stride)
    # Spread evenly, so the last and the first dot are not crowded together.
    count = max(1, rays // stride)
    return np.arange(count) * rays // count


def _rounded(value: float, digits: int) -> float | None:
    return None if math.isnan(value) else round(float(value), digits)


def point_view(model: TerrainModel, lng: float, lat: float, params: Mapping) -> dict:
    """The horizon in all directions, rated for the view in ``params``.

    Raises ``OutsideDatasetError`` when the position has no elevation data.
    """
    x, y = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True).transform(lng, lat)
    azimuths = np.arange(round(360.0 / RAY_STEP_DEG)) * RAY_STEP_DEG
    observer_height = params["observer_height"]
    target = params["target_altitude_deg"]
    horizon_m = params["horizon_km"] * 1000.0
    radius_m = params["radius_km"] * 1000.0

    result = horizon_for_observer(model, x, y, observer_height, azimuths, horizon_m, radius_m)
    scored = score_azimuths(result.angle_deg, result.checked_m, target, horizon_m)
    bare = ground_height(model.terrain, x, y)
    ground, eye = round(bare, 1), round(bare + observer_height, 1)

    cone = view_rays(params["azimuth"], params["fov"], RAY_STEP_DEG)
    in_cone = HorizonResult(**{name: values[cone] for name, values in vars(result).items()})
    summary = summarize(azimuths[cone], in_cone, target, horizon_m)
    summary.update(ground_m=ground, eye_m=eye)

    grid_az = np.radians(to_grid_azimuth(azimuths, model.crs, lng, lat))
    kind = kinds(model, x, y, grid_az, result)
    assumed = _assumed_height(model, x, y, grid_az, result.blocker_m, kind)
    visible_km2 = result.visible_m * (math.radians(RAY_STEP_DEG) / 1e6)
    horizon = [
        {
            "azimuth": float(azimuth),
            # Fine enough that the browser rates it as the server does.
            "angle_deg": _rounded(angle, 4),
            "blocker_km": round(float(blocker) / 1000.0, 2),
            # Rounded down, so that "ends too early" stays true.
            "checked_km": math.floor(checked / 10.0) / 100.0,
            "status": str(status),
            "kind": int(what),
            "farthest_km": round(float(farthest) / 1000.0, 2),
            "visible_km2": round(float(visible), 6),
            **({"assumed": True} if guessed else {}),
        }
        for azimuth, angle, blocker, checked, status, what, farthest, visible, guessed in zip(
            azimuths.tolist(), result.angle_deg, result.blocker_m, result.checked_m,
            scored["status"], kind, result.view_m, visible_km2, assumed,
        )
    ]

    shortest = int(np.argmin(result.checked_m))
    warnings = model.warnings + horizon_warnings(
        round(float(result.checked_m[shortest]) / 1000.0, 2), params["horizon_km"],
        azimuth=float(azimuths[shortest]),
    )
    samples: list[dict] = []
    spacing_m = used_spacing_m = params.get("display_spacing_m") or DEFAULT_SPACING_M
    if params.get("include_dots"):
        asked = view_azimuths(params["azimuth"], params["fov"], RAY_STEP_DEG)
        rings, used_spacing_m = _rings(asked.size, radius_m, spacing_m, params["fov"] >= 360.0)
        samples = _dots(model, x, y, lng, lat, observer_height, asked, radius_m, used_spacing_m,
                        rings)
    if used_spacing_m != spacing_m:
        warnings.append({
            "code": "SPACING_WIDENED",
            "message": f"Dots are {used_spacing_m:g} m apart to keep the result readable.",
            "params": {"spacing_m": used_spacing_m},
        })
    return {
        "type": "PointView",
        "observer": [lng, lat],
        "ground_m": ground,
        "eye_m": eye,
        "relief_m": _relief(model.terrain, x, y, bare),
        "summary": summary,
        "horizon": horizon,
        "samples": {"type": "FeatureCollection", "features": samples},
        "meta": {
            "count": len(samples),
            "display_spacing_m": used_spacing_m,
            "warnings": warnings,
        },
    }


def _relief(terrain: Grid, x: float, y: float, ground: float) -> float:
    """Height of the ground at ``(x, y)`` above the average within ``RELIEF_M``."""
    reach = math.ceil(RELIEF_M / terrain.cell)
    row = math.floor((terrain.y0 - y) / terrain.cell)
    col = math.floor((x - terrain.x0) / terrain.cell)
    rows = slice(max(0, row - reach), row + reach + 1)
    cols = slice(max(0, col - reach), col + reach + 1)
    data = terrain.data[rows, cols]
    south = (np.arange(data.shape[0]) + rows.start - row) * terrain.cell
    east = (np.arange(data.shape[1]) + cols.start - col) * terrain.cell
    around = data[(south[:, None] ** 2 + east[None, :] ** 2 <= RELIEF_M**2) & ~np.isnan(data)]
    # Adding zero turns -0.0 into 0.0.
    return round(ground - float(around.mean(dtype=float)), 1) + 0.0 if around.size else 0.0


def _assumed_height(model: TerrainModel, x: float, y: float, grid_az_rad: np.ndarray,
                    blocker_m: np.ndarray, kind: np.ndarray) -> np.ndarray:
    """Whether the obstacle that limits each ray has the default height."""
    assumed = np.zeros(kind.size, dtype=bool)
    if model.known is None or model.flags is None:
        return assumed
    near = model.surface
    col = np.floor((x + np.sin(grid_az_rad) * blocker_m - near.x0) / near.cell - 0.5)
    row = np.floor((near.y0 - y - np.cos(grid_az_rad) * blocker_m) / near.cell - 0.5)
    obstacle = np.flatnonzero((kind == VEGETATION) | (kind == BUILDING))
    # The four cells the height is interpolated from.
    for dr, dc in ((0, 0), (0, 1), (1, 0), (1, 1)):
        cells = (row[obstacle].astype(int) + dr, col[obstacle].astype(int) + dc)
        unknown = model.flags[cells] & (VEGETATION_UNKNOWN | BUILDING_UNKNOWN) != 0
        height = near.data[cells] - model.terrain.data[cells]
        # Higher than anything known there, so the default was used.
        higher = height > model.known[cells] / 10.0 + OBSTACLE_M
        assumed[obstacle] |= unknown & higher
    return assumed


def _rings(rays: int, radius_m: float, spacing_m: float,
           full_circle: bool) -> tuple[list[np.ndarray], float]:
    """The rays with a dot, ring by ring, and the spacing used.

    The spacing is doubled until there are at most ``MAX_DOTS`` dots.
    """
    while True:
        rings, dots = [], 0
        for k in range(int(radius_m // spacing_m)):
            rings.append(ring_rays(rays, (k + 1) * spacing_m, spacing_m, full_circle))
            dots += rings[-1].size
            if dots > settings.MAX_DOTS:
                break
        else:
            return rings, spacing_m
        spacing_m *= 2


def _dots(model, x, y, lng, lat, observer_height, azimuths, radius_m, spacing_m,
          rings) -> list[dict]:
    states = profile_states(model, x, y, observer_height, azimuths, radius_m, spacing_m)
    if not rings:
        return []
    ray = np.concatenate(rings)
    ring = np.repeat(np.arange(len(rings)), [r.size for r in rings])
    state = states[ray, ring]
    known = np.isin(state, list(STATE_NAMES))
    ray, ring, state = ray[known], ring[known], state[known]

    distance = (ring + 1) * spacing_m
    grid = np.radians(to_grid_azimuth(azimuths, model.crs, lng, lat))[ray]
    dot_lng, dot_lat = to_wgs84(
        model.crs, x + np.sin(grid) * distance, y + np.cos(grid) * distance
    )
    return [
        {
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(a, 6), round(b, 6)]},
            "properties": {
                "state": STATE_NAMES[s],
                "azimuth": round(az, 2),
                "distance_m": round(d, 2),
            },
        }
        for a, b, s, az, d in zip(
            dot_lng.tolist(), dot_lat.tolist(), state.tolist(),
            azimuths[ray].tolist(), distance.tolist(),
        )
    ]
