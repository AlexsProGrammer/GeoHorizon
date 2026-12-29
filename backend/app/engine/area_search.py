"""Score many observer positions inside a search area."""

from __future__ import annotations

import math
import os
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Callable, Mapping

import numpy as np
import shapely

from app.engine.horizon import (
    convergences,
    empty_result,
    ground_height,
    to_wgs84,
    trace_into,
    view_azimuths,
)
from app.engine import skyline
from app.engine.scoring import summarize
from app.engine.sightlines import RAY_STEP_DEG
from app.engine.terrain_model import TerrainModel

__all__ = [
    "SearchCancelled", "grid_frame", "rate_skylines", "sample_grid_points", "score_points",
    "trace_skylines",
]

# Positions are handed to the threads in blocks of at most this many ...
CHUNK = 128
MIN_CHUNK = 4
# ... and of about this many rays, so that wide views use all threads too.
CHUNK_RAYS = 10_000
# A full-circle view is slow, so cancelling is also checked inside a chunk.
CANCEL_EVERY = 16
# A position without elevation data.
NO_DATA = {
    "score": None, "score_min": None, "score_max": None, "visible_km2": 0.0,
    "known_fraction": 0.0, "mean_horizon_deg": None,
    "worst_horizon_deg": None, "worst_azimuth": None, "checked_km": 0.0,
    "view_distance_km": 0.0, "largest_blocked_deg": None, "ground_m": None, "eye_m": None,
}


class SearchCancelled(Exception):
    pass


def grid_frame(search_area, grid_step_m: float) -> tuple[int, int, int, int]:
    """``(west, south, columns, rows)`` of the grid points around ``search_area``.

    The grid is fixed: its points are multiples of ``grid_step_m``, so that
    overlapping searches share positions. ``west`` and ``south`` are the first
    multiples.
    """
    minx, miny, maxx, maxy = search_area.bounds
    west, south = math.ceil(minx / grid_step_m), math.ceil(miny / grid_step_m)
    columns = max(0, math.floor(maxx / grid_step_m) - west + 1)
    rows = max(0, math.floor(maxy / grid_step_m) - south + 1)
    return west, south, columns, rows


def sample_grid_points(search_area, grid_step_m: float) -> list[tuple]:
    """The points of the fixed grid that lie inside the search polygon.

    ``search_area`` must already be in the DEM's projected CRS.
    """
    if grid_step_m <= 0 or search_area.is_empty:
        return []
    west, south, columns, rows = grid_frame(search_area, grid_step_m)
    ys = np.arange(south, south + rows) * grid_step_m
    # One column at a time: a thin area with a large bounding box must not
    # allocate the whole box.
    shapely.prepare(search_area)
    points: list[tuple] = []
    for x in (np.arange(west, west + columns) * grid_step_m).tolist():
        inside = ys[shapely.contains_xy(search_area, x, ys)]
        points.extend((x, y) for y in inside.tolist())
    return points


def _trace_all(
    model: TerrainModel,
    points: list[tuple],
    azimuths: np.ndarray,
    *,
    horizon_m: float,
    view_m: float,
    observer_height: float,
    store: Callable,
    threads: int | None,
    on_progress: Callable[[int, int], None] | None,
    is_cancelled: Callable[[], bool] | None,
) -> None:
    """Trace ``azimuths`` from every point in threads.

    ``store(index, x, y, grid_az_rad, result)`` gets each position with data.
    ``on_progress(done, total)`` runs in the calling thread; ``is_cancelled``
    must be safe to call from any thread.
    """
    total = len(points)
    if not total:
        return
    threads = threads or os.cpu_count() or 1
    chunk = max(MIN_CHUNK, min(CHUNK, CHUNK_RAYS // azimuths.size, math.ceil(total / (threads * 4))))
    xy = np.asarray(points, dtype=float)
    convergence = convergences(model.crs, *to_wgs84(model.crs, xy[:, 0], xy[:, 1]))
    stop = threading.Event()

    def trace_chunk(start: int) -> int:
        end = min(start + chunk, total)
        out = empty_result(azimuths.size)
        for i in range(start, end):
            if (i - start) % CANCEL_EVERY == 0 and (
                stop.is_set() or (is_cancelled is not None and is_cancelled())
            ):
                stop.set()
                return i - start
            x, y = xy[i]
            ground = ground_height(model.terrain, x, y)
            if not np.isnan(ground):
                grid_az = np.radians(azimuths - convergence[i])
                trace_into(model, x, y, ground + observer_height, grid_az, horizon_m, view_m, out)
                store(i, x, y, grid_az, out)
        return end - start

    done = 0
    with ThreadPoolExecutor(max_workers=threads) as pool:
        futures = [pool.submit(trace_chunk, start) for start in range(0, total, chunk)]
        try:
            for future in as_completed(futures):
                done += future.result()
                if stop.is_set():
                    break
                if on_progress is not None:
                    on_progress(done, total)
        finally:
            stop.set()

    if done < total:
        raise SearchCancelled()


def trace_skylines(
    model: TerrainModel,
    points: list[tuple],
    *,
    horizon_m: float,
    view_m: float,
    observer_height: float,
    threads: int | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> dict[str, np.ndarray]:
    """The layers of ``skyline.LAYERS``, one row per ``(x, y)`` in the model CRS."""
    layers = skyline.empty_layers(len(points))

    def store(i, x, y, grid_az, out):
        skyline.encode(layers, i, model, x, y, grid_az, out, horizon_m)

    _trace_all(
        model, points, skyline.AZIMUTHS, horizon_m=horizon_m, view_m=view_m,
        observer_height=observer_height, store=store, threads=threads,
        on_progress=on_progress, is_cancelled=is_cancelled,
    )
    return layers


def _features(model: TerrainModel, points: list[tuple], observer_height: float,
              summary: Callable[[int], dict]) -> list[dict]:
    """One GeoJSON point feature per point; ``summary(index)`` for those with data."""
    if not points:
        return []
    xy = np.asarray(points, dtype=float)
    lng, lat = to_wgs84(model.crs, xy[:, 0], xy[:, 1])
    features = []
    for i, (x, y) in enumerate(xy.tolist()):
        ground = ground_height(model.terrain, x, y)
        if np.isnan(ground):
            properties = dict(NO_DATA)
        else:
            properties = summary(i)
            properties["ground_m"] = round(ground, 1)
            properties["eye_m"] = round(ground + observer_height, 1)
        features.append({
            "type": "Feature",
            "properties": properties,
            "geometry": {
                "type": "Point",
                "coordinates": [round(float(lng[i]), 6), round(float(lat[i]), 6)],
            },
        })
    return features


def rate_skylines(model: TerrainModel, points: list[tuple], layers: dict,
                  params: Mapping) -> list[dict]:
    """Features from stored skylines, rated for the view in ``params``."""
    def summary(i: int) -> dict:
        return skyline.rate(
            {name: layer[i] for name, layer in layers.items()},
            params["azimuth"], params["fov"], params["target_altitude_deg"],
            params["horizon_km"] * 1000.0,
        )

    return _features(model, points, params["observer_height"], summary)


def score_points(
    model: TerrainModel,
    points: list[tuple],
    params: Mapping,
    *,
    threads: int | None = None,
    ray_step: float = RAY_STEP_DEG,
    is_cancelled: Callable[[], bool] | None = None,
) -> list[dict]:
    """Features calculated directly for the view in ``params``, in the order of ``points``."""
    azimuths = view_azimuths(params["azimuth"], params["fov"], ray_step)
    target = params["target_altitude_deg"]
    horizon_m = params["horizon_km"] * 1000.0
    summaries: dict[int, dict] = {}

    def store(i, _x, _y, _grid_az, out):
        summaries[i] = summarize(azimuths, out, target, horizon_m)

    _trace_all(
        model, points, azimuths, horizon_m=horizon_m, view_m=params["radius_km"] * 1000.0,
        observer_height=params["observer_height"], store=store, threads=threads,
        on_progress=None, is_cancelled=is_cancelled,
    )
    return _features(model, points, params["observer_height"], summaries.__getitem__)
