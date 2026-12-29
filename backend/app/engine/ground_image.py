"""The ground that one observer sees, as a north-up image with one class per pixel."""

from __future__ import annotations

import io
import math

import numpy as np
from PIL import Image

from app.engine.horizon import (
    BLOCKED,
    CLEAR,
    GRAZING,
    UNKNOWN,
    convergences,
    profile_states,
    to_wgs84,
)
from app.engine.skyline import OBSTACLE_M
from app.engine.terrain_model import TerrainModel

__all__ = ["ground_image", "ground_layer", "ray_step"]

# A larger image adds little and costs time and memory in the browser.
MAX_SIZE = 1024
# From this radius on, rays of 0.5° are far enough apart to make the edges look blocky.
FINE_FROM_M = 20_000.0

OUTSIDE, VISIBLE, TREETOP, BARELY, HIDDEN, NO_DATA = range(6)
# As in ``ground.ts``, which reads the class from the colour. The first is transparent.
PALETTE = (
    (0, 0, 0),
    (34, 197, 94),
    (134, 239, 172),
    (234, 179, 8),
    (159, 90, 90),
    (156, 163, 175),
)
_CLASS_OF_STATE = np.zeros(4, dtype=np.uint8)
_CLASS_OF_STATE[[CLEAR, GRAZING, BLOCKED, UNKNOWN]] = VISIBLE, BARELY, HIDDEN, NO_DATA


def ray_step(radius_m: float) -> float:
    return 0.25 if radius_m >= FINE_FROM_M else 0.5


def ground_image(model: TerrainModel, x: float, y: float, states: np.ndarray, radius_m: float,
                 spacing_m: float, size: int) -> np.ndarray:
    """``size`` × ``size`` classes of the square of ``radius_m`` around ``(x, y)``.

    ``states`` are those of ``profile_states``: one row per ray, evenly around the
    circle from true north, and one column per ``spacing_m``.
    """
    pixel_m = 2.0 * radius_m / size
    offsets = -radius_m + (np.arange(size) + 0.5) * pixel_m
    east, north = offsets[None, :], -offsets[:, None]
    distance = np.hypot(east, north)

    # True = grid + meridian convergence.
    convergence = convergences(model.crs, *to_wgs84(model.crs, x, y))
    azimuth = np.degrees(np.arctan2(east, north)) + convergence
    ray = np.rint(azimuth * (states.shape[0] / 360.0)).astype(np.int32) % states.shape[0]
    column = np.clip(np.rint(distance / spacing_m).astype(np.int32) - 1, 0, states.shape[1] - 1)
    classes = _CLASS_OF_STATE[states[ray, column]]

    # Where something stands on the ground, what is seen is its top, also "barely":
    # a person below it would not be seen.
    near = model.surface
    col = np.floor((x + east - near.x0) / near.cell).astype(np.int32)[0]
    row = np.floor((near.y0 - y - north) / near.cell).astype(np.int32)[:, 0]
    cols = np.flatnonzero((col >= 0) & (col < near.data.shape[1]))
    rows = np.flatnonzero((row >= 0) & (row < near.data.shape[0]))
    cells = np.ix_(row[rows], col[cols])
    obstacle = np.zeros((size, size), dtype=bool)
    obstacle[np.ix_(rows, cols)] = near.data[cells] - model.terrain.data[cells] > OBSTACLE_M
    classes[obstacle & ((classes == VISIBLE) | (classes == BARELY))] = TREETOP

    classes[distance > radius_m] = OUTSIDE
    return classes


def _png(classes: np.ndarray) -> bytes:
    image = Image.fromarray(classes).convert("P")
    image.putpalette([channel for colour in PALETTE for channel in colour])
    buffer = io.BytesIO()
    image.save(buffer, format="PNG", transparency=OUTSIDE, optimize=True)
    return buffer.getvalue()


def ground_layer(model: TerrainModel, x: float, y: float, observer_height: float,
                 radius_m: float) -> tuple[bytes, dict]:
    """``(png, meta)`` of the ground seen from ``(x, y)`` within ``radius_m``."""
    size = min(MAX_SIZE, math.ceil(2.0 * radius_m / model.surface.cell))
    pixel_m = 2.0 * radius_m / size
    step = ray_step(radius_m)
    azimuths = np.arange(round(360.0 / step)) * step
    states = profile_states(model, x, y, observer_height, azimuths, radius_m, pixel_m)
    classes = ground_image(model, x, y, states, radius_m, pixel_m, size)

    west, east, south, north = x - radius_m, x + radius_m, y - radius_m, y + radius_m
    lng, lat = to_wgs84(
        model.crs, np.array([west, east, east, west]), np.array([north, north, south, south])
    )
    return _png(classes), {
        # North-west, north-east, south-east, south-west.
        "corners": [[round(float(a), 7), round(float(b), 7)] for a, b in zip(lng, lat)],
        "metres_per_pixel": round(pixel_m, 3),
    }
