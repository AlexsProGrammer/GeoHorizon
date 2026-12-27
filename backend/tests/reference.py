"""Slow, simple horizon calculation used to check the engine.

It deliberately imports nothing from ``app.engine``.
"""

from __future__ import annotations

import math

EARTH_RADIUS_M = 6_371_000.0
REFRACTION = 0.13


def _height(grid, row: float, col: float) -> float:
    """Bilinear height; row/col count from the centre of the first cell.

    Returns NaN outside the grid.
    """
    r, c = math.floor(row), math.floor(col)
    if r < 0 or c < 0 or r + 1 >= grid.shape[0] or c + 1 >= grid.shape[1]:
        return math.nan
    fr, fc = row - r, col - c
    north = float(grid[r, c]) * (1 - fc) + float(grid[r, c + 1]) * fc
    south = float(grid[r + 1, c]) * (1 - fc) + float(grid[r + 1, c + 1]) * fc
    return north * (1 - fr) + south * fr


def highest_angle(surface, cell, row, col, eye, azimuth_deg, max_m, step_m=1.0) -> float:
    """Highest angle in degrees along one ray from the centre of ``(row, col)``."""
    east = math.sin(math.radians(azimuth_deg))
    north = math.cos(math.radians(azimuth_deg))
    best = -math.inf
    for n in range(1, int(max_m / step_m) + 1):
        d = n * step_m
        z = _height(surface, row - north * d / cell, col + east * d / cell)
        if math.isnan(z):
            break
        drop = d * d * (1 - REFRACTION) / (2 * EARTH_RADIUS_M)
        best = max(best, math.atan2(z - drop - eye, d))
    return math.degrees(best)
