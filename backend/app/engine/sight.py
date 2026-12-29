"""From which positions can a target be seen? One line per position."""

from __future__ import annotations

import math
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from typing import Callable

import numpy as np
from numba import njit

from app.engine.area_search import SearchCancelled
from app.engine.geo import OutsideDatasetError
from app.engine.horizon import (
    EFFECTIVE_DIAMETER_M,
    GRAZING_MARGIN_M,
    _surface,
    ground_height,
)
from app.engine.peaks import SUMMIT_REACH_M, summit_height, terrain_height
from app.engine.terrain_model import TerrainModel

__all__ = ["BARELY", "HIDDEN", "SearchCancelled", "SightResult", "UNKNOWN", "VISIBLE",
           "sight_search", "target_ground"]

VISIBLE, BARELY, HIDDEN, UNKNOWN = 0, 1, 2, 3
CHUNK = 256


@njit(nogil=True, cache=True)
def _trace_to(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px,
              xs, ys, eyes, tx, ty, target_z, stop_short, margin_m, out_state, out_missed):
    """The same rule as ``trace_profile``, towards one point. NaN eyes are unknown."""
    for i in range(xs.size):
        out_state[i] = 3
        out_missed[i] = np.nan
        eye = eyes[i]
        if math.isnan(eye):
            continue
        dx = tx - xs[i]
        dy = ty - ys[i]
        distance = math.sqrt(dx * dx + dy * dy)
        if distance <= stop_short:
            out_state[i] = 0
            out_missed[i] = 0.0
            continue
        sx = dx / distance
        sy = dy / distance
        best = -1e18
        complete = True
        d = n_px
        while d < distance - stop_short:
            z = _surface(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px,
                         xs[i] + sx * d, ys[i] + sy * d)
            if math.isnan(z):
                complete = False
                break
            slope = (z - d * d / EFFECTIVE_DIAMETER_M - eye) / d
            best = max(best, slope)
            d += n_px if d < 2000.0 else max(n_px, d / 400.0)
        target = (target_z - distance * distance / EFFECTIVE_DIAMETER_M - eye) / distance
        missed = max(0.0, (best - target) * distance)
        if missed > margin_m:
            out_state[i] = 2  # a block stays one, even if the data ends behind it
        elif not complete:
            continue
        else:
            out_state[i] = 0 if missed <= 0.01 else 1
        out_missed[i] = missed


@dataclass(frozen=True)
class SightResult:
    """One value per position."""

    state: np.ndarray  # VISIBLE, BARELY, HIDDEN or UNKNOWN
    missed_m: np.ndarray  # how far below the line of sight the target stays; NaN if unknown


def target_ground(model: TerrainModel, x: float, y: float, summit: bool = False) -> float:
    """The ground under a target. Raises ``OutsideDatasetError`` without data."""
    height = summit_height(model, x, y) if summit else terrain_height(model, x, y)
    if math.isnan(height):
        raise OutsideDatasetError("The target has no elevation data.")
    return height


def sight_search(
    model: TerrainModel,
    points: list[tuple],
    target: tuple[float, float],
    *,
    observer_height: float,
    target_height: float = 0.0,
    summit: bool = False,
    threads: int | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> SightResult:
    """Whether the target at ``target`` (model CRS) is seen from each of ``points``.

    ``summit``: the target is a named peak, so the highest ground around it counts
    and the peak does not hide itself.
    """
    tx, ty = target
    target_z = target_ground(model, tx, ty, summit) + target_height
    near, far = model.surface, model.far
    stop_short = SUMMIT_REACH_M if summit else 0.5 * near.cell
    xy = np.asarray(points, dtype=float).reshape(-1, 2)
    total = len(xy)
    state = np.full(total, UNKNOWN, np.uint8)
    missed = np.full(total, np.nan)

    def trace(start: int) -> int:
        if is_cancelled is not None and is_cancelled():
            raise SearchCancelled()
        part = slice(start, start + CHUNK)
        xs, ys = np.ascontiguousarray(xy[part, 0]), np.ascontiguousarray(xy[part, 1])
        eyes = np.array([ground_height(model.terrain, x, y) for x, y in zip(xs, ys)])
        _trace_to(near.data, near.x0, near.y0, near.cell, far.data, far.x0, far.y0, far.cell,
                  xs, ys, eyes + observer_height, tx, ty, target_z, stop_short,
                  GRAZING_MARGIN_M, state[part], missed[part])
        return xs.size

    done = 0
    with ThreadPoolExecutor(max_workers=threads or os.cpu_count() or 1) as pool:
        futures = [pool.submit(trace, start) for start in range(0, total, CHUNK)]
        for future in as_completed(futures):
            done += future.result()
            if on_progress is not None:
                on_progress(done, total)
    return SightResult(state, missed)


def warm_up() -> None:
    data = np.zeros((8, 8), dtype=np.float32)
    grid = (data, 0.0, 8.0, 1.0)
    point = np.full(1, 4.0)
    _trace_to(*grid, *grid, point, point, point, 6.0, 4.0, 1.0, 0.5, GRAZING_MARGIN_M,
              np.empty(1, np.uint8), np.empty(1))
