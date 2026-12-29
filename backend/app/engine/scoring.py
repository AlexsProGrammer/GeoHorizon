"""Status of each azimuth and the score of a position."""

from __future__ import annotations

import math

import numpy as np

# An azimuth with less data than this (or than the horizon distance) is unknown.
MIN_CHECKED_M = 10_000.0
TIGHT_DEG = 0.5
# The lowest score of each colour, as in ``quality.ts``.
GREEN_MIN = 0.7
YELLOW_MIN = 0.3


def _colour(score: float) -> int:
    return (score >= YELLOW_MIN) + (score >= GREEN_MIN)


def score_azimuths(angle_deg, checked_m, target_altitude_deg: float, horizon_m: float) -> dict:
    """``score_directions`` for azimuths checked up to ``checked_m``."""
    angle = np.asarray(angle_deg, dtype=float)
    early = np.asarray(checked_m, dtype=float) < min(MIN_CHECKED_M, horizon_m)
    return score_directions(angle, early, target_altitude_deg)


def score_directions(angle_deg, early, target_altitude_deg: float) -> dict:
    """The scores, ``known_fraction`` and one ``status`` per azimuth.

    ``early`` marks azimuths whose data ends too early. ``score_min`` and
    ``score_max`` count the unknown directions as blocked and as open; ``score``
    is ``None`` when the two have different colours.
    """
    angle = np.asarray(angle_deg, dtype=float)

    # The first matching rule wins: a block stays one even if the data ends early.
    status = np.select(
        [
            angle > target_altitude_deg,
            early | np.isnan(angle),
            target_altitude_deg - angle < TIGHT_DEG,
        ],
        ["blocked", "unknown", "tight"],
        default="open",
    )
    blocked = int(np.count_nonzero(status == "blocked"))
    unknown = int(np.count_nonzero(status == "unknown"))
    known = status.size - unknown
    good = known - blocked
    low, high = good / status.size, (good + unknown) / status.size

    score = None
    if known and _colour(low) == _colour(high):
        score = round(good / known, 4)
    return {
        "score": score,
        "score_min": round(low, 4),
        "score_max": round(high, 4),
        "known_fraction": round(known / status.size, 4),
        "status": status,
    }


def largest_blocked_deg(azimuths, status) -> float:
    """Width of the widest run of blocked directions, in degrees.

    ``azimuths`` are evenly spaced and clockwise. On a full circle a run
    continues across north.
    """
    blocked = np.asarray(status) == "blocked"
    if blocked.size < 2:
        return 0.0
    step = float((azimuths[1] - azimuths[0]) % 360.0)
    full_circle = blocked.size * step >= 360.0 - 1e-6
    # The rays of a directional view include both edges.
    width = 360.0 if full_circle else (blocked.size - 1) * step
    if blocked.all():
        return round(width, 2)
    if full_circle:
        # Start at an open direction, so that no run is split in two.
        blocked = np.roll(blocked, -int(np.argmin(blocked)))
    edges = np.diff(np.concatenate(([0], blocked.astype(np.int8), [0])))
    runs = np.flatnonzero(edges == -1) - np.flatnonzero(edges == 1)
    return round(min(float(runs.max(initial=0)) * step, width), 2)


def _visible_km2(azimuths, visible_m) -> float:
    """Visible ground of a view, from the visible ground per radian of each ray."""
    step = float((azimuths[1] - azimuths[0]) % 360.0) if len(azimuths) > 1 else 0.0
    # The rays of a directional view include both edges.
    full_circle = len(azimuths) * step >= 360.0 - 1e-6
    width = 360.0 if full_circle else (len(azimuths) - 1) * step
    return round(float(np.mean(visible_m)) * math.radians(width) / 1e6, 3)


def summarize(azimuths, result, target_altitude_deg: float, horizon_m: float,
              scored: dict | None = None) -> dict:
    """The result fields of one position, without its ground and eye height.

    ``checked_km`` is the shortest checked distance of any azimuth, and
    ``view_distance_km`` the mean over all azimuths.
    """
    scored = scored or score_azimuths(
        result.angle_deg, result.checked_m, target_altitude_deg, horizon_m
    )
    summary = {
        "score": scored["score"],
        "score_min": scored["score_min"],
        "score_max": scored["score_max"],
        "known_fraction": scored["known_fraction"],
        "mean_horizon_deg": None,
        "worst_horizon_deg": None,
        "worst_azimuth": None,
        "checked_km": round(float(result.checked_m.min()) / 1000.0, 2),
        "view_distance_km": round(float(result.view_m.mean()) / 1000.0, 2),
        "largest_blocked_deg": largest_blocked_deg(azimuths, scored["status"]),
        "visible_km2": _visible_km2(azimuths, result.visible_m),
    }
    if not np.all(np.isnan(result.angle_deg)):
        worst = int(np.nanargmax(result.angle_deg))
        summary["mean_horizon_deg"] = round(float(np.nanmean(result.angle_deg)), 2)
        summary["worst_horizon_deg"] = round(float(result.angle_deg[worst]), 2)
        summary["worst_azimuth"] = round(float(azimuths[worst]), 2)
    return summary


def horizon_warnings(min_checked_km: float, horizon_km: float,
                     azimuth: float | None = None) -> list[dict]:
    """Warn when elevation data ended before the requested horizon distance.

    ``azimuth`` is the direction that was checked the shortest, if there is one.
    """
    if min_checked_km >= horizon_km:
        return []
    params = {"min_checked_km": min_checked_km}
    if azimuth is not None:
        params["azimuth"] = azimuth
    return [{
        "code": "HORIZON_DATA_LIMITED",
        "message": "Elevation data ends before the horizon distance in some directions.",
        "params": params,
    }]
