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
from app.engine.scoring import summarize
from app.engine.terrain_model import TerrainModel

__all__ = ["SearchCancelled", "area_ray_step", "sample_grid_points", "score_points"]

# Positions are handed to the threads in blocks of at most this many ...
CHUNK = 128
MIN_CHUNK = 4
# ... and of about this many rays, so that wide views use all threads too.
CHUNK_RAYS = 10_000
# A full-circle view is slow, so cancelling is also checked inside a chunk.
CANCEL_EVERY = 16
# A position without elevation data.
NO_DATA = {
    "score": None, "known_fraction": 0.0, "mean_horizon_deg": None,
    "worst_horizon_deg": None, "worst_azimuth": None, "checked_km": 0.0,
    "view_distance_km": 0.0, "largest_blocked_deg": None, "ground_m": None, "eye_m": None,
}


class SearchCancelled(Exception):
    pass


def area_ray_step(fov: float) -> float:
    """Degrees between the rays of an area search: at most 181 rays per position."""
    if fov <= 90.0:
        return 0.5
    return 1.0 if fov <= 180.0 else 2.0


def sample_grid_points(search_area, grid_step_m: float) -> list[tuple]:
    """Generate a regular grid of (x, y) points inside the search polygon.

    ``search_area`` must already be in the DEM's projected CRS. Points are
    spaced ``grid_step_m`` apart and only kept when inside the polygon.
    """
    minx, miny, maxx, maxy = search_area.bounds
    if grid_step_m <= 0:
        return []
    xs = np.arange(minx, maxx + grid_step_m * 1e-9, grid_step_m)
    ys = np.arange(miny, maxy + grid_step_m * 1e-9, grid_step_m)
    if xs.size == 0 or ys.size == 0:
        return []
    # One column at a time: a thin area with a large bounding box must not
    # allocate the whole box.
    shapely.prepare(search_area)
    points: list[tuple] = []
    for x in xs.tolist():
        inside = ys[shapely.contains_xy(search_area, x, ys)]
        points.extend((x, y) for y in inside.tolist())
    return points


def score_points(
    model: TerrainModel,
    points: list[tuple],
    params: Mapping,
    *,
    threads: int | None = None,
    ray_step: float | None = None,
    on_progress: Callable[[int, int], None] | None = None,
    is_cancelled: Callable[[], bool] | None = None,
) -> list[dict]:
    """One GeoJSON point feature per ``(x, y)`` in the model CRS, in the same order.

    ``params`` holds the request fields; ``ray_step`` defaults to
    ``area_ray_step`` of its view. ``on_progress(done, total)`` runs in the
    calling thread; ``is_cancelled`` must be safe to call from any thread.
    """
    if not points:
        return []
    total = len(points)
    azimuths = view_azimuths(
        params["azimuth"], params["fov"], ray_step or area_ray_step(params["fov"])
    )
    threads = threads or os.cpu_count() or 1
    chunk = max(MIN_CHUNK, min(CHUNK, CHUNK_RAYS // azimuths.size, math.ceil(total / (threads * 4))))
    target = params["target_altitude_deg"]
    horizon_m = params["horizon_km"] * 1000.0
    view_m = params["radius_km"] * 1000.0
    observer_height = params["observer_height"]

    xy = np.asarray(points, dtype=float)
    lng, lat = to_wgs84(model.crs, xy[:, 0], xy[:, 1])
    convergence = convergences(model.crs, lng, lat)

    features: list[dict | None] = [None] * total
    stop = threading.Event()

    def score_chunk(start: int) -> int:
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
            if np.isnan(ground):
                properties = dict(NO_DATA)
            else:
                eye = ground + observer_height
                trace_into(model, x, y, eye, np.radians(azimuths - convergence[i]),
                           horizon_m, view_m, out)
                properties = summarize(azimuths, out, target, horizon_m)
                properties["ground_m"] = round(ground, 1)
                properties["eye_m"] = round(eye, 1)
            features[i] = {
                "type": "Feature",
                "properties": properties,
                "geometry": {
                    "type": "Point",
                    "coordinates": [round(float(lng[i]), 6), round(float(lat[i]), 6)],
                },
            }
        return end - start

    done = 0
    with ThreadPoolExecutor(max_workers=threads) as pool:
        futures = [pool.submit(score_chunk, start) for start in range(0, total, chunk)]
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
    return features
