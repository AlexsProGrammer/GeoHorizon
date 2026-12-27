"""Status of each azimuth and the score of a position."""

from __future__ import annotations

import numpy as np

# An azimuth with less data than this (or than the horizon distance) is unknown.
MIN_CHECKED_M = 10_000.0
TIGHT_DEG = 0.5
MIN_KNOWN_FRACTION = 0.5


def score_azimuths(angle_deg, checked_m, target_altitude_deg: float, horizon_m: float) -> dict:
    """``score``, ``known_fraction`` and one ``status`` per azimuth."""
    angle = np.asarray(angle_deg, dtype=float)
    checked = np.asarray(checked_m, dtype=float)

    # The first matching rule wins: a block stays one even if the data ends early.
    status = np.select(
        [
            angle > target_altitude_deg,
            (checked < min(MIN_CHECKED_M, horizon_m)) | np.isnan(angle),
            target_altitude_deg - angle < TIGHT_DEG,
        ],
        ["blocked", "unknown", "tight"],
        default="open",
    )
    blocked = int(np.count_nonzero(status == "blocked"))
    known = status.size - int(np.count_nonzero(status == "unknown"))
    known_fraction = known / status.size

    score = None
    if known and known_fraction >= MIN_KNOWN_FRACTION:
        score = round((known - blocked) / known, 4)
    return {"score": score, "known_fraction": round(known_fraction, 4), "status": status}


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
        "known_fraction": scored["known_fraction"],
        "mean_horizon_deg": None,
        "worst_horizon_deg": None,
        "worst_azimuth": None,
        "checked_km": round(float(result.checked_m.min()) / 1000.0, 2),
        "view_distance_km": round(float(result.view_m.mean()) / 1000.0, 2),
    }
    if not np.all(np.isnan(result.angle_deg)):
        worst = int(np.nanargmax(result.angle_deg))
        summary["mean_horizon_deg"] = round(float(np.nanmean(result.angle_deg)), 2)
        summary["worst_horizon_deg"] = round(float(result.angle_deg[worst]), 2)
        summary["worst_azimuth"] = round(float(azimuths[worst]), 2)
    return summary


def horizon_warnings(min_checked_km: float, horizon_km: float) -> list[dict]:
    """Warn when elevation data ended before the requested horizon distance."""
    if min_checked_km >= horizon_km:
        return []
    return [{
        "code": "HORIZON_DATA_LIMITED",
        "message": "Elevation data ends before the horizon distance in some directions.",
    }]
