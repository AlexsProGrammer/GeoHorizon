"""Synthetic terrain with the observer in the centre cell.

Each builder returns ``(terrain, surface)``: bare ground, and ground plus
obstacles. They differ only where something stands on the ground.
Row 0 is north, column 0 is west.
"""

from __future__ import annotations

import numpy as np

SIZE = 801
CELL = 5.0
CENTRE = SIZE // 2

# On the central meridian of UTM 32N, so grid north equals true north.
OBSERVER_X = 500_000.0
OBSERVER_Y = 5_300_000.0
X0 = OBSERVER_X - (CENTRE + 0.5) * CELL  # west edge
Y0 = OBSERVER_Y + (CENTRE + 0.5) * CELL  # north edge

EFFECTIVE_DIAMETER_M = 2.0 * 6_371_000.0 / (1.0 - 0.13)


def offsets() -> tuple[np.ndarray, np.ndarray]:
    """East and north distance in metres of every cell centre from the observer."""
    index = (np.arange(SIZE) - CENTRE) * CELL
    east, north = np.meshgrid(index, -index)
    return east, north


def _along_across(azimuth: float) -> tuple[np.ndarray, np.ndarray]:
    east, north = offsets()
    s, c = np.sin(np.radians(azimuth)), np.cos(np.radians(azimuth))
    return east * s + north * c, east * c - north * s


def _ground() -> np.ndarray:
    return np.zeros((SIZE, SIZE), dtype=np.float32)


def flat():
    return _ground(), _ground()


def hilltop(height: float):
    east, north = offsets()
    terrain = (height * np.exp(-(east**2 + north**2) / (2 * 400.0**2))).astype(np.float32)
    return terrain, terrain.copy()


def wall(distance_m: float, height_m: float, azimuth: float):
    """A 10 m thick wall across the whole grid, facing the observer."""
    along, _ = _along_across(azimuth)
    surface = _ground()
    surface[(along >= distance_m - 0.01) & (along < distance_m + 9.99)] = height_m
    return _ground(), surface


def single_tree(distance_m: float, height_m: float, azimuth: float):
    s, c = np.sin(np.radians(azimuth)), np.cos(np.radians(azimuth))
    col = CENTRE + int(round(distance_m * s / CELL))
    row = CENTRE - int(round(distance_m * c / CELL))
    surface = _ground()
    surface[row, col] = height_m
    return _ground(), surface


def forest(half_width_m: float, height_m: float = 30.0):
    east, north = offsets()
    surface = _ground()
    surface[(np.abs(east) <= half_width_m) & (np.abs(north) <= half_width_m)] = height_m
    return _ground(), surface


def forest_edge(open_side: str, height_m: float = 30.0):
    """Observer on the last open cell; forest on the side opposite ``open_side``."""
    east, north = offsets()
    forested = {"west": east > 0, "east": east < 0, "north": north < 0, "south": north > 0}
    surface = _ground()
    surface[forested[open_side]] = height_m
    return _ground(), surface


def ridge(azimuth: float, angle_deg: float, distance_m: float = 1000.0, eye_height: float = 1.8):
    """A terrain ridge seen at ``angle_deg`` from the observer's eye."""
    along, _ = _along_across(azimuth)
    height = (
        eye_height
        + distance_m * np.tan(np.radians(angle_deg))
        + distance_m**2 / EFFECTIVE_DIAMETER_M
    )
    terrain = _ground()
    terrain[(along >= distance_m - 0.01) & (along < distance_m + 19.99)] = height
    return terrain, terrain.copy()


def slope_up(azimuth: float, gradient: float):
    along, _ = _along_across(azimuth)
    terrain = (along * gradient).astype(np.float32)
    return terrain, terrain.copy()


def random_hills(seed: int, count: int = 40):
    """Smooth hills, none narrower than many cells."""
    rng = np.random.default_rng(seed)
    east, north = offsets()
    terrain = np.zeros((SIZE, SIZE))
    for _ in range(count):
        cx, cy = rng.uniform(-2000.0, 2000.0, size=2)
        width = rng.uniform(100.0, 400.0)
        height = rng.uniform(-20.0, 80.0)
        terrain += height * np.exp(-((east - cx) ** 2 + (north - cy) ** 2) / (2 * width**2))
    terrain = terrain.astype(np.float32)
    return terrain, terrain.copy()
