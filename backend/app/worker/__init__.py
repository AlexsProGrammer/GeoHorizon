from celery import Celery
from celery.signals import worker_process_init, worker_ready
import logging
import os
import threading
import time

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
)


@worker_process_init.connect
def _compile_kernels(**_):
    # The first Numba call takes seconds; do it before the first request.
    from app.engine.horizon import warm_up

    warm_up()


def _clean_up_forever() -> None:
    from app.core.results import delete_old_results
    from app.core.settings import CLEANUP_INTERVAL_S

    while True:
        try:
            delete_old_results()
        except Exception:
            logging.getLogger(__name__).warning("Cleaning up results failed", exc_info=True)
        time.sleep(CLEANUP_INTERVAL_S)


@worker_ready.connect
def _start_cleanup(**_):
    threading.Thread(target=_clean_up_forever, daemon=True).start()
