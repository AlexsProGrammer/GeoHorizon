"""The best positions of an area search."""

from __future__ import annotations

import math

__all__ = ["BEST_COUNT", "best_spots", "min_spot_distance"]

BEST_COUNT = 10


def min_spot_distance(grid_step_m: float) -> float:
    """Listed spots are at least this far apart, so they differ in place."""
    return max(3.0 * grid_step_m, 200.0)


def best_spots(features: list[dict], xy: list[tuple], grid_step_m: float,
               *, by: str = "score", limit: int = BEST_COUNT) -> list[int]:
    """Indices of the best ``features``, best first.

    ``by`` is ``score`` or ``view_distance_km``; higher is better, then a lower
    mean horizon, then the order of the grid. By ``score``, positions without
    one are left out and the others are ranked by ``score_min``. ``xy`` holds the positions of the
    features in metres.
    """
    def usable(properties: dict) -> bool:
        # A position without elevation data has a view distance of zero.
        return properties["ground_m" if by == "view_distance_km" else by] is not None

    def rank(index: int) -> tuple:
        properties = features[index]["properties"]
        horizon = properties["mean_horizon_deg"]
        value = properties["score_min" if by == "score" else by]
        return -value, math.inf if horizon is None else horizon, index

    candidates = sorted(
        (i for i, f in enumerate(features) if usable(f["properties"])), key=rank
    )
    distance = min_spot_distance(grid_step_m)
    chosen: list[int] = []
    for index in candidates:
        if all(math.dist(xy[index], xy[other]) >= distance for other in chosen):
            chosen.append(index)
            if len(chosen) == limit:
                break
    return chosen
