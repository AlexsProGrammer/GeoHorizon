"""Celery tasks for the two analysis modes.

The outcome of a task lives in its job record (``app.core.jobs``) and result
file, not in the Celery result backend.
"""

from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Callable

from celery.exceptions import SoftTimeLimitExceeded
from pyproj import Transformer
from shapely.geometry import Point, shape
from shapely.ops import transform as shp_transform

from app.core import jobs, settings
from app.core.db import SessionLocal
from app.core.results import delete_result, write_result
from app.engine.area_search import SearchCancelled, sample_grid_points, score_points
from app.engine.geo import DatasetError, OutsideDatasetError
from app.engine.scoring import horizon_warnings
from app.engine.sightlines import point_view
from app.engine.terrain_model import TerrainModel, build_terrain_model
from app.worker import celery_app

log = logging.getLogger(__name__)


@contextmanager
def _heartbeat(job_id: str):
    """Keep the job alive during steps that report no progress."""
    done = threading.Event()

    def beat():
        while not done.wait(settings.JOB_HEARTBEAT_S):
            try:
                jobs.touch(job_id)
            except Exception:
                log.warning("Heartbeat of job %s failed", job_id, exc_info=True)

    thread = threading.Thread(target=beat, daemon=True)
    thread.start()
    try:
        yield
    finally:
        done.set()
        thread.join()


def _run(job_id: str, calculate: Callable[[str, dict], dict], params: dict) -> None:
    """Run one job and record its outcome. Cancelled jobs never start."""
    if not jobs.update(job_id, 0, "Starting"):
        return
    try:
        with _heartbeat(job_id):
            write_result(job_id, calculate(job_id, params))
            if not jobs.finish(job_id):
                delete_result(job_id)  # cancelled while the file was written
    except SearchCancelled:
        pass
    except (DatasetError, OutsideDatasetError) as error:
        jobs.fail(job_id, str(error))
    except SoftTimeLimitExceeded:
        jobs.fail(job_id, "The calculation took too long. Choose a smaller area or a larger grid step.")
    except Exception:
        log.exception("Job %s failed", job_id)
        jobs.fail(job_id, "The calculation failed. See the worker log for details.")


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


def _area_search(job_id: str, params: dict) -> dict:
    area = shape(params["search_area"])
    model = _load_terrain(job_id, params, area)
    to_dem = Transformer.from_crs("EPSG:4326", model.crs, always_xy=True)
    points = sample_grid_points(shp_transform(to_dem.transform, area), params["grid_step_m"])

    def progress(done: int, total: int) -> None:
        jobs.update(job_id, 20 + 75 * done // total, f"Scoring positions ({done:,} of {total:,})")

    jobs.update(job_id, 20, f"Scoring positions (0 of {len(points):,})")
    features = score_points(
        model, points, params,
        threads=settings.VIEWSHED_THREADS,
        on_progress=progress,
        is_cancelled=lambda: jobs.is_cancelled(job_id),
    )

    checked = [f["properties"]["checked_km"] for f in features if f["properties"]["eye_m"] is not None]
    warnings = list(model.warnings)
    if checked:
        warnings += horizon_warnings(min(checked), params["horizon_km"])
    jobs.update(job_id, 97, "Saving the result")
    return {
        "type": "FeatureCollection",
        "features": features,
        "meta": {"settings": params, "count": len(features), "warnings": warnings},
    }


def _point_view(job_id: str, params: dict) -> dict:
    model = _load_terrain(job_id, params, Point(params["lng"], params["lat"]))
    _check_cancelled(job_id)
    jobs.update(job_id, 50, "Tracing the horizon")
    result = point_view(model, params["lng"], params["lat"], params)
    result["meta"]["settings"] = params
    jobs.update(job_id, 90, "Saving the result")
    return result


@celery_app.task(name="viewshed.area_search", soft_time_limit=600, time_limit=660, ignore_result=True)
def run_area_search(job_id: str, params: dict) -> None:
    _run(job_id, _area_search, params)


@celery_app.task(name="viewshed.point_view", soft_time_limit=120, time_limit=150, ignore_result=True)
def run_point_view(job_id: str, params: dict) -> None:
    _run(job_id, _point_view, params)
