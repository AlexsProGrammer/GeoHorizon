"""Celery tasks that import files; their state lives in a job record."""

import logging
from pathlib import Path

from app.core import jobs, settings
from app.core.db import engine
from app.engine import prepared
from app.worker import celery_app
from app.worker.job_runner import run_job
from app.worker.raster_import import import_elevation
from app.worker.vector_import import import_obstacles

RASTER_EXTS = (".tif", ".vrt")
VECTOR_EXTS = (".pbf",)
SUPPORTED_EXTS = RASTER_EXTS + VECTOR_EXTS

log = logging.getLogger(__name__)


@celery_app.task(name="ingestion.prepare_data", ignore_result=True)
def prepare_data(job_id: str):
    def work() -> None:
        summary = prepared.prepare_all(
            engine, settings.PROCESSED_DIR,
            on_progress=lambda progress, step: jobs.update(job_id, progress, step),
        )
        if not jobs.calculation_running():
            prepared.remove_stale(engine, settings.PROCESSED_DIR, settings.TERRAIN_CACHE_DIR)
        jobs.finish(job_id, summary)

    run_job(job_id, work, show_errors=True)


def queue_preparation() -> None:
    """Prepare what is new after an import or a deletion."""
    try:
        job_id = jobs.create("prepare")
        jobs.remember_preparation(job_id)
        prepare_data.apply_async(args=[job_id], task_id=job_id)
    except Exception:
        # Calculations work without prepared files, only slower.
        log.warning("Could not queue the preparation", exc_info=True)


def _import(job_id: str, file_path: str, extensions: tuple, work) -> None:
    def run() -> None:
        if Path(file_path).suffix.lower() not in extensions:
            raise ValueError(f"Unsupported file: {Path(file_path).name}")
        summary = work(lambda progress, step: jobs.update(job_id, progress, step))
        # Queued first, so that there is no moment that looks finished.
        queue_preparation()
        jobs.finish(job_id, summary)

    # The reason an import failed helps to fix the file, so it is shown.
    run_job(job_id, run, show_errors=True)


@celery_app.task(name="ingestion.process_elevation_file", ignore_result=True)
def process_elevation_file(
    job_id: str, file_path: str, crs: str | None = None, nodata: float | None = None,
    role: str | None = None,
):
    _import(job_id, file_path, RASTER_EXTS, lambda progress: import_elevation(
        engine, Path(file_path), settings.PROCESSED_DIR,
        crs=crs, nodata=nodata, role=role, on_progress=progress,
    ))


@celery_app.task(name="ingestion.process_vector_file", ignore_result=True)
def process_vector_file(job_id: str, file_path: str):
    _import(job_id, file_path, VECTOR_EXTS, lambda progress: import_obstacles(
        engine, Path(file_path), on_progress=progress,
    ))
