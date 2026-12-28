"""The result for a single observer: horizon per azimuth and map dots."""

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
    ground_height,
    horizon_for_observer,
    profile_states,
    to_grid_azimuth,
    to_wgs84,
    view_azimuths,
)
from app.engine.scoring import horizon_warnings, score_azimuths, summarize
from app.engine.terrain_model import TerrainModel

__all__ = ["point_view", "ring_rays"]

RAY_STEP_DEG = 0.5
DEFAULT_SPACING_M = 25.0
STATE_NAMES = {CLEAR: "clear", GRAZING: "grazing", BLOCKED: "blocked"}


def ring_rays(rays: int, distance_m: float, spacing_m: float, full_circle: bool) -> np.ndarray:
    """Which rays get a dot on the ring at ``distance_m``."""
    stride = max(1, math.ceil(spacing_m / (distance_m * math.radians(RAY_STEP_DEG))))
    if not full_circle:
        return np.arange(0, rays, stride)
    # Spread evenly, so the last and the first dot are not crowded together.
    count = max(1, rays // stride)
    return np.arange(count) * rays // count


def _rounded(value: float, digits: int = 2) -> float | None:
    return None if math.isnan(value) else round(float(value), digits)


def point_view(model: TerrainModel, lng: float, lat: float, params: Mapping) -> dict:
    """Horizon, score and dots seen from a WGS84 position.

    Raises ``OutsideDatasetError`` when the position has no elevation data.
    """
    x, y = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True).transform(lng, lat)
    azimuths = view_azimuths(params["azimuth"], params["fov"], RAY_STEP_DEG)
    observer_height = params["observer_height"]
    target = params["target_altitude_deg"]
    horizon_m = params["horizon_km"] * 1000.0
    radius_m = params["radius_km"] * 1000.0
    spacing_m = params.get("display_spacing_m") or DEFAULT_SPACING_M

    result = horizon_for_observer(model, x, y, observer_height, azimuths, horizon_m, radius_m)
    scored = score_azimuths(result.angle_deg, result.checked_m, target, horizon_m)
    bare = ground_height(model.terrain, x, y)
    ground, eye = round(bare, 1), round(bare + observer_height, 1)
    summary = summarize(azimuths, result, target, horizon_m, scored)
    summary.update(ground_m=ground, eye_m=eye)

    horizon = [
        {
            "azimuth": round(float(azimuth), 2),
            "angle_deg": _rounded(angle),
            "blocker_km": round(float(blocker) / 1000.0, 2),
            "checked_km": round(float(checked) / 1000.0, 2),
            "status": str(status),
        }
        for azimuth, angle, blocker, checked, status in zip(
            azimuths, result.angle_deg, result.blocker_m, result.checked_m, scored["status"]
        )
    ]
    full_circle = params["fov"] >= 360.0
    rings, used_spacing_m = _rings(azimuths.size, radius_m, spacing_m, full_circle)
    samples = _dots(model, x, y, lng, lat, observer_height, azimuths, radius_m, used_spacing_m,
                    rings)
    shortest = float(azimuths[int(np.argmin(result.checked_m))])
    warnings = model.warnings + horizon_warnings(
        summary["checked_km"], params["horizon_km"], azimuth=round(shortest, 2)
    )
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
        "summary": summary,
        "horizon": horizon,
        "samples": {"type": "FeatureCollection", "features": samples},
        "meta": {
            "count": len(samples),
            "display_spacing_m": used_spacing_m,
            "warnings": warnings,
        },
    }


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
