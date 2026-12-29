"""Celery tasks for the two analysis modes.

The outcome of a task lives in its job record (``app.core.jobs``) and result
file, not in the Celery result backend.
"""

from __future__ import annotations

import time
from typing import Callable

import numpy as np
from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform as shp_transform

from app.core import jobs, settings
from app.core.db import SessionLocal
from app.core.results import delete_result, request_key, write_result
from app.engine.access import filter_positions, load_access
from app.engine.area_search import (
    SearchCancelled,
    area_ray_step,
    sample_grid_points,
    score_points,
)
from app.engine.ranking import best_spots
from app.engine.horizon import view_azimuths
from app.engine.prepared import VEGETATION_UNKNOWN
from app.engine.scoring import horizon_warnings
from app.engine.sightlines import RAY_STEP_DEG, point_view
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


def _record_speed(positions: int, params: dict, seconds: float) -> None:
    """Remember the speed, for the expected time of the next search."""
    rays = view_azimuths(params["azimuth"], params["fov"], area_ray_step(params["fov"])).size
    if positions and seconds > 0:
        jobs.record_speed(positions * rays / seconds)


def _refine(job_id: str, model: TerrainModel, points: list, params: dict,
            features: list[dict], listed: list[int]) -> None:
    """Calculate the listed spots of a wide view again with the fine ray step."""
    if area_ray_step(params["fov"]) <= RAY_STEP_DEG:
        return
    fine = score_points(
        model, [points[i] for i in listed], params,
        threads=settings.VIEWSHED_THREADS,
        ray_step=RAY_STEP_DEG,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )
    for index, feature in zip(listed, fine):
        features[index]["properties"].update(feature["properties"])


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


def _area_search(job_id: str, params: dict) -> dict:
    area = shape(params["search_area"])
    model = _load_terrain(job_id, params, area)
    to_dem = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    grid = sample_grid_points(shp_transform(to_dem.transform, area), params["grid_step_m"])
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

    def progress(done: int, total: int) -> None:
        jobs.update(job_id, 20 + 75 * done // total, f"Scoring positions ({done:,} of {total:,})")

    jobs.update(job_id, 20, f"Scoring positions (0 of {len(points):,})")
    started = time.monotonic()
    features = score_points(
        model, points, params,
        threads=settings.VIEWSHED_THREADS,
        on_progress=progress,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )
    _record_speed(len(points), params, time.monotonic() - started)

    for feature, distance in zip(features, path_distance.tolist()):
        # NaN: no way within the search distance, or none imported.
        feature["properties"]["path_distance_m"] = round(distance) if distance == distance else None

    checked = [f["properties"]["checked_km"] for f in features if f["properties"]["eye_m"] is not None]
    warnings = model.warnings + access.warnings
    if checked:
        warnings += horizon_warnings(min(checked), params["horizon_km"])
    # Indices into ``features``, for the two goals of the app.
    best = best_spots(features, points, params["grid_step_m"])
    best_view = best_spots(features, points, params["grid_step_m"], by="view_distance_km")
    listed = sorted(set(best) | set(best_view))
    _refine(job_id, model, points, params, features, listed)
    jobs.update(job_id, 96, "Checking the tree heights")
    _certainty(job_id, model, points, params, features, listed)
    jobs.update(job_id, 97, "Saving the result")
    return {
        "type": "FeatureCollection",
        "features": features,
        "best": best,
        "best_view": best_view,
        "meta": {
            "settings": params, "count": len(features), "skipped": skipped, "warnings": warnings,
        },
    }


def _point_view(job_id: str, params: dict) -> dict:
    model = _load_terrain(job_id, params, Point(params["lng"], params["lat"]))
    _check_cancelled(job_id)
    jobs.update(job_id, 50, "Tracing the horizon")
    result = point_view(model, params["lng"], params["lat"], params)
    result["meta"]["settings"] = params
    jobs.update(job_id, 90, "Saving the result")
    return result


@celery_app.task(name="viewshed.area_search", soft_time_limit=1800, time_limit=1860, ignore_result=True)
def run_area_search(job_id: str, params: dict, request: str | None = None) -> None:
    _run(job_id, "area", _area_search, params, request)


@celery_app.task(name="viewshed.point_view", soft_time_limit=120, time_limit=150, ignore_result=True)
def run_point_view(job_id: str, params: dict, request: str | None = None) -> None:
    _run(job_id, "point", _point_view, params, request)
