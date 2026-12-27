"""Run the work of one background job and record how it ended."""

from __future__ import annotations

import logging
import threading
from contextlib import contextmanager
from typing import Callable

from celery.exceptions import SoftTimeLimitExceeded

from app.core import jobs, settings
from app.engine.area_search import SearchCancelled
from app.engine.geo import DatasetError, OutsideDatasetError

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


def run_job(job_id: str, work: Callable[[], None], *, show_errors: bool = False) -> None:
    """Call ``work``, which marks the job as finished. Cancelled jobs never start.

    With ``show_errors`` the message of any exception reaches the user.
    """
    if not jobs.update(job_id, 0, "Starting"):
        return
    try:
        with _heartbeat(job_id):
            work()
    except SearchCancelled:
        pass
    except (DatasetError, OutsideDatasetError) as error:
        jobs.fail(job_id, str(error))
    except SoftTimeLimitExceeded:
        jobs.fail(job_id, "The calculation took too long. Choose a smaller area or a larger grid step.")
    except Exception as error:
        log.exception("Job %s failed", job_id)
        jobs.fail(
            job_id,
            str(error) if show_errors else "The calculation failed. See the worker log for details.",
        )
