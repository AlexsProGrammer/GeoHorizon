from celery import Celery
from celery.signals import worker_process_init, worker_ready, worker_shutting_down
import logging
import os
import threading
import time

from app.core import jobs, settings

broker_url = os.getenv("CELERY_BROKER_URL", "redis://redis:6379/0")
result_backend = os.getenv("CELERY_RESULT_BACKEND", "redis://redis:6379/0")

celery_app = Celery(
    "geohorizon",
    broker=broker_url,
    backend=result_backend,
    include=["app.worker.ingestion_tasks", "app.worker.viewshed_tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_track_started=True,
    result_expires=3600,
    worker_prefetch_multiplier=1,
    # An import can take long and must not block the calculations.
    task_routes={"ingestion.*": {"queue": settings.IMPORT_QUEUE}},
)


@worker_process_init.connect
def _compile_kernels(**_):
    # The queues chosen with -Q; the import worker traces no rays.
    if set(celery_app.amqp.queues.consume_from) == {settings.IMPORT_QUEUE}:
        return
    # The first Numba call takes seconds; do it before the first request.
    from app.engine import horizon, sight

    horizon.warm_up()
    sight.warm_up()


def clean_up() -> None:
    """Delete old result files, terrain tiles and skylines."""
    from app.core.results import delete_old_results
    from app.engine.skyline_cache import prune
    from app.engine.terrain_tiles import prune_cache

    delete_old_results()
    prune_cache(settings.TERRAIN_CACHE_DIR)
    prune(settings.PROCESSED_DIR / "skylines", settings.SKYLINE_CACHE_GB * 1e9)


def _remove_stale_files() -> None:
    """Prepared files of replaced data, once no calculation can still use them."""
    from app.core.db import engine
    from app.engine.prepared import remove_stale

    if not jobs.calculation_running():
        remove_stale(engine, settings.PROCESSED_DIR, settings.TERRAIN_CACHE_DIR)


def _clean_up_forever() -> None:
    while True:
        try:
            clean_up()
            _remove_stale_files()
        except Exception:
            logging.getLogger(__name__).warning("Cleaning up failed", exc_info=True)
        time.sleep(settings.CLEANUP_INTERVAL_S)


_stopping = threading.Event()
_served: list[str] = []  # the queues of this worker


def _beat_forever() -> None:
    while not _stopping.is_set():
        try:
            jobs.beat_worker(_served)
        except Exception:
            logging.getLogger(__name__).warning("Worker heartbeat failed", exc_info=True)
        _stopping.wait(settings.WORKER_BEAT_S)


@worker_ready.connect
def _start_background_threads(**_):
    _served[:] = celery_app.amqp.queues.consume_from
    threading.Thread(target=_beat_forever, daemon=True).start()
    if settings.CALCULATION_QUEUE in _served:
        threading.Thread(target=_clean_up_forever, daemon=True).start()


@worker_shutting_down.connect
def _report_shutdown(**_):
    # So that a stopped worker is noticed at once, not only when the heartbeat expires.
    _stopping.set()
    try:
        jobs.forget_worker(_served)
    except Exception:
        logging.getLogger(__name__).warning("Could not remove the heartbeat", exc_info=True)
