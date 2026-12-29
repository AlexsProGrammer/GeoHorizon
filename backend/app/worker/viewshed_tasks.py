"""Celery tasks for the two analysis modes.

The outcome of a task lives in its job record (``app.core.jobs``) and result
file, not in the Celery result backend.
"""

from __future__ import annotations

import time
from typing import Callable

import numpy as np
from pyproj import Geod, Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform as shp_transform

from app.core import jobs, settings
from app.core.db import SessionLocal
from app.core.results import (
    delete_result,
    request_key,
    write_image,
    write_layers,
    write_result,
)
from app.engine.access import filter_positions, load_access, path_distances
from app.engine.area_search import (
    SearchCancelled,
    grid_frame,
    rate_skylines,
    sample_grid_points,
    score_points,
    trace_skylines,
)
from app.engine.ground_image import ground_layer
from app.engine.peaks import find_peaks, load_peaks
from app.engine.sight import sight_search, target_ground
from app.engine.ranking import best_spots
from app.engine.horizon import to_wgs84, ground_height
from app.engine.prepared import VEGETATION_UNKNOWN
from app.engine.scoring import horizon_warnings
from app.engine.sightlines import RAY_STEP_DEG, point_view
from app.engine.skyline import DTYPES, LAYERS, RAYS
from app.engine.skyline_cache import SkylineCache, cache_key
from app.engine.terrain_model import TerrainModel, build_terrain_model
from app.models.gis import data_versions
from app.worker import celery_app
from app.worker.job_runner import run_job


def _remember(job_id: str, kind: str, params: dict, request: str) -> None:
    """Offer the result to the next equal request."""
    with SessionLocal() as session:
        versions = data_versions(session)
    # Not if the data changed while this was calculated.
    if request_key(kind, params, versions) == request:
        jobs.remember_result(request, job_id)


def _run(
    job_id: str, kind: str, calculate: Callable[[str, dict], dict], params: dict,
    request: str | None,
) -> None:
    """Calculate, save the result file and record the outcome."""

    def work() -> None:
        write_result(job_id, calculate(job_id, params))
        if not jobs.finish(job_id):
            delete_result(job_id)  # cancelled while the file was written
        elif request is not None:
            _remember(job_id, kind, params, request)

    run_job(job_id, work)


def _check_cancelled(job_id: str) -> None:
    if jobs.is_cancelled(job_id):
        raise SearchCancelled()


def _load_terrain(job_id: str, params: dict, area_4326) -> TerrainModel:
    jobs.update(job_id, 5, "Loading elevation and obstacle data")
    with SessionLocal() as session:
        return build_terrain_model(
            session,
            params["dataset"],
            area_4326,
            params["horizon_km"],
            params["tree_height"],
            params["building_height"],
            processed_dir=settings.PROCESSED_DIR,
            checkpoint=lambda: _check_cancelled(job_id),
        )


def _record_speed(positions: int, seconds: float) -> None:
    """Remember the speed, for the expected time of the next search."""
    if positions and seconds > 0:
        jobs.record_speed(positions * RAYS / seconds)


def _data_versions() -> list[str]:
    with SessionLocal() as session:
        return data_versions(session)


def _skylines(job_id: str, model: TerrainModel, points: list, params: dict,
              versions: list[str]) -> tuple[dict, int]:
    """``(layers, positions already known)``: from the cache, the rest traced."""
    xy = np.asarray(points, dtype=float).reshape(-1, 2)
    cache = SkylineCache(
        settings.PROCESSED_DIR / "skylines", cache_key(params["dataset"], versions, params)
    )
    layers, found = cache.load(xy)
    known, total = int(found.sum()), len(points)
    jobs.note(job_id, positions=total, known_positions=known)
    # Positions without elevation data are not traced and not stored.
    missing = np.flatnonzero(~found & np.array(
        [not np.isnan(ground_height(model.terrain, x, y)) for x, y in xy.tolist()], dtype=bool
    ))
    suffix = f", {known:,} of {total:,} already known" if known else ""

    def progress(done: int, count: int) -> None:
        jobs.update(job_id, 20 + 75 * done // count,
                    f"Scoring positions ({done:,} of {count:,}{suffix})")

    jobs.update(job_id, 20, f"Scoring positions (0 of {len(missing):,}{suffix})")
    if not len(missing):
        return layers, known
    started = time.monotonic()
    traced = trace_skylines(
        model, xy[missing],
        horizon_m=params["horizon_km"] * 1000.0,
        view_m=params["radius_km"] * 1000.0,
        observer_height=params["observer_height"],
        threads=settings.VIEWSHED_THREADS,
        on_progress=progress,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )
    _record_speed(len(missing), time.monotonic() - started)
    for name, layer in traced.items():
        layers[name][missing] = layer
    # Not if the data changed while this was calculated.
    if _data_versions() == versions:
        cache.store(xy[missing], traced)
    return layers, known


def _refine(job_id: str, model: TerrainModel, points: list, params: dict,
            features: list[dict], listed: list[int]) -> None:
    """Calculate the listed spots again with the fine ray step."""
    fine = score_points(
        model, [points[i] for i in listed], params,
        threads=settings.VIEWSHED_THREADS,
        ray_step=RAY_STEP_DEG,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )
    for index, feature in zip(listed, fine):
        features[index]["properties"].update(feature["properties"])


GROUND_LAYER = "ground"  # the image of a point result

# How far off the assumed tree height may be.
TREE_HEIGHT_DOUBT_M = 5.0


def _certainty(job_id: str, model: TerrainModel, points: list, params: dict,
               features: list[dict], listed: list[int]) -> None:
    """Add ``score_range`` to the listed spots: the score with lower and higher trees."""
    scores = {index: [features[index]["properties"]["score"]] for index in listed}
    if np.any(model.flags & VEGETATION_UNKNOWN):
        tree = params["tree_height"]
        for height in (max(0.0, tree - TREE_HEIGHT_DOUBT_M), tree + TREE_HEIGHT_DOUBT_M):
            variant = score_points(
                model.with_tree_height(height), [points[i] for i in listed], params,
                threads=settings.VIEWSHED_THREADS,
                ray_step=RAY_STEP_DEG,
                is_cancelled=lambda: jobs.is_cancelled(job_id),
            )
            for index, feature in zip(listed, variant):
                scores[index].append(feature["properties"]["score"])
    for index, values in scores.items():
        if values[0] is not None:
            known = [value for value in values if value is not None]
            features[index]["properties"]["score_range"] = [min(known), max(known)]


def _grid(model: TerrainModel, area, step: float) -> dict:
    """The frame of the grid, to draw the result as an image."""
    west, south, columns, rows = grid_frame(area, step)
    corners = []
    if columns and rows:
        # The outer edges: half a step beyond the first and last points.
        left, right = (west - 0.5) * step, (west + columns - 0.5) * step
        bottom, top = (south - 0.5) * step, (south + rows - 0.5) * step
        lng, lat = to_wgs84(
            model.crs, np.array([left, right, right, left]), np.array([top, top, bottom, bottom])
        )
        corners = [[round(float(a), 7), round(float(b), 7)] for a, b in zip(lng, lat)]
    return {"step_m": step, "cols": columns, "rows": rows, "corners": corners}


def _add_cells(features: list[dict], points: list, area, step: float) -> None:
    """``cell`` = row * columns + column of the grid, with row 0 in the north."""
    west, south, columns, rows = grid_frame(area, step)
    for feature, (x, y) in zip(features, points):
        row = south + rows - 1 - round(y / step)
        feature["properties"]["cell"] = row * columns + round(x / step) - west


def _area_search(job_id: str, params: dict) -> dict:
    area = shape(params["search_area"])
    # Before loading: an import meanwhile must not be stored under the new versions.
    versions = _data_versions()
    model = _load_terrain(job_id, params, area)
    to_dem = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    projected = shp_transform(to_dem.transform, area)
    step = params["grid_step_m"]
    grid = sample_grid_points(projected, step)
    _check_cancelled(job_id)
    jobs.update(job_id, 15, "Loading paths and water")
    with SessionLocal() as session:
        access = load_access(session, area, model.crs)
    points, path_distance, skipped = filter_positions(
        model, grid, access,
        skip_buildings_water=params["skip_buildings_water"],
        skip_dense_forest=params["skip_dense_forest"],
        max_path_distance_m=params["max_path_distance_m"],
    )

    layers, known = _skylines(job_id, model, points, params, versions)
    _check_cancelled(job_id)
    jobs.update(job_id, 95, "Rating positions")
    features = rate_skylines(model, points, layers, params)
    _add_cells(features, points, projected, step)

    for feature, distance in zip(features, path_distance.tolist()):
        # NaN: no way within the search distance, or none imported.
        feature["properties"]["path_distance_m"] = round(distance) if distance == distance else None

    checked = [f["properties"]["checked_km"] for f in features if f["properties"]["eye_m"] is not None]
    warnings = model.warnings + access.warnings
    if checked:
        warnings += horizon_warnings(min(checked), params["horizon_km"])
    # Indices into ``features``, for the two goals of the app.
    best = best_spots(features, points, step)
    best_view = best_spots(features, points, step, by="view_distance_km")
    listed = sorted(set(best) | set(best_view))
    _check_cancelled(job_id)
    jobs.update(job_id, 96, "Refining the best spots")
    _refine(job_id, model, points, params, features, listed)
    jobs.update(job_id, 96, "Checking the tree heights")
    _certainty(job_id, model, points, params, features, listed)
    jobs.update(job_id, 97, "Saving the result")
    # Before the result file, so that a finished job is always complete.
    write_layers(job_id, {name: layers[name].astype(DTYPES[name]) for name in DTYPES})
    return {
        "type": "FeatureCollection",
        "features": features,
        "best": best,
        "best_view": best_view,
        "meta": {
            "settings": params, "count": len(features), "skipped": skipped, "warnings": warnings,
            "grid": _grid(model, projected, step),
            "layers": {"rays": RAYS, "types": LAYERS},
            "known_positions": known,
        },
    }


def _add_peaks(model: TerrainModel, x: float, y: float, params: dict, result: dict) -> None:
    """Named peaks, and how far the next path is, for comparing places."""
    with SessionLocal() as session:
        peaks, limited = load_peaks(
            session, params["lng"], params["lat"], params["horizon_km"] * 1000.0
        )
        access = load_access(
            session, Point(params["lng"], params["lat"]).buffer(1e-5), model.crs
        )
    result["peaks"] = find_peaks(
        model, x, y, params["observer_height"], peaks, params["horizon_km"] * 1000.0
    )
    result["meta"]["peaks_limited"] = limited
    distance = float(path_distances(access.ways, np.array([[x, y]]))[0])
    result["path_distance_m"] = None if np.isnan(distance) else round(distance)


def _point_view(job_id: str, params: dict) -> dict:
    model = _load_terrain(job_id, params, Point(params["lng"], params["lat"]))
    _check_cancelled(job_id)
    jobs.update(job_id, 50, "Tracing the horizon")
    result = point_view(model, params["lng"], params["lat"], params)
    result["meta"]["settings"] = params
    jobs.update(job_id, 75, "Drawing the visible ground")
    to_dem = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    x, y = to_dem.transform(params["lng"], params["lat"])
    _add_peaks(model, x, y, params, result)
    png, result["meta"]["ground"] = ground_layer(
        model, x, y, params["observer_height"], params["radius_km"] * 1000.0
    )
    _check_cancelled(job_id)
    jobs.update(job_id, 90, "Saving the result")
    # Before the result file, so that a finished job is always complete.
    write_image(job_id, GROUND_LAYER, png)
    return result


def _sight_search(job_id: str, params: dict) -> dict:
    area = shape(params["search_area"])
    lng, lat = params["target"]["lng"], params["target"]["lat"]
    # The terrain has to reach the target from every position.
    _, _, distances = Geod(ellps="WGS84").inv(
        [lng] * len(area.exterior.coords), [lat] * len(area.exterior.coords), *area.exterior.xy
    )
    model = _load_terrain(job_id, {**params, "horizon_km": max(distances) / 1000.0 + 1.0}, area)
    to_dem = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    projected = shp_transform(to_dem.transform, area)
    step = params["grid_step_m"]
    grid = sample_grid_points(projected, step)
    _check_cancelled(job_id)
    jobs.update(job_id, 15, "Loading paths and water")
    with SessionLocal() as session:
        access = load_access(session, area, model.crs)
    points, _, skipped = filter_positions(
        model, grid, access,
        skip_buildings_water=params["skip_buildings_water"],
        skip_dense_forest=params["skip_dense_forest"],
        max_path_distance_m=params["max_path_distance_m"],
    )
    target = to_dem.transform(lng, lat)
    ground = target_ground(model, *target, params["summit"])

    def progress(done: int, count: int) -> None:
        jobs.update(job_id, 20 + 75 * done // count,
                    f"Looking from each position ({done:,} of {count:,})")

    found = sight_search(
        model, points, target,
        observer_height=params["observer_height"],
        target_height=params["target_height"],
        summit=params["summit"],
        threads=settings.VIEWSHED_THREADS,
        on_progress=progress,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )
    features = [{"properties": {}} for _ in points]
    _add_cells(features, points, projected, step)
    return {
        "type": "Sight",
        "target": {"lng": lng, "lat": lat, "ground_m": round(ground, 1),
                   "height_m": params["target_height"]},
        "cells": [feature["properties"]["cell"] for feature in features],
        "states": found.state.tolist(),
        "missed_m": [None if m != m else round(m, 1) for m in found.missed_m.tolist()],
        "meta": {
            "settings": params, "count": len(points), "skipped": skipped,
            "warnings": model.warnings + access.warnings,
            "grid": _grid(model, projected, step),
        },
    }


@celery_app.task(name="viewshed.sight_search", soft_time_limit=1800, time_limit=1860, ignore_result=True)
def run_sight_search(job_id: str, params: dict, request: str | None = None) -> None:
    _run(job_id, "sight", _sight_search, params, request)


@celery_app.task(name="viewshed.area_search", soft_time_limit=1800, time_limit=1860, ignore_result=True)
def run_area_search(job_id: str, params: dict, request: str | None = None) -> None:
    _run(job_id, "area", _area_search, params, request)


@celery_app.task(name="viewshed.point_view", soft_time_limit=120, time_limit=150, ignore_result=True)
def run_point_view(job_id: str, params: dict, request: str | None = None) -> None:
    _run(job_id, "point", _point_view, params, request)
