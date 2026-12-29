"""Result files of finished jobs."""

from __future__ import annotations

import hashlib
import json
import logging
import os
import time
from pathlib import Path

from app.core import settings
from app.engine import ENGINE_VERSION

log = logging.getLogger(__name__)


def request_key(kind: str, params: dict, versions: list[str]) -> str:
    """Equal for requests that must have equal results."""
    content = json.dumps(
        [kind, params, sorted(versions), ENGINE_VERSION], sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(content.encode()).hexdigest()


def result_path(job_id: str) -> Path:
    return settings.RESULTS_DIR / f"{job_id}.json"


def write_result(job_id: str, result: dict) -> None:
    """Write under a temporary name, so a half-written file is never read."""
    path = result_path(job_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    try:
        temporary.write_text(json.dumps(result, separators=(",", ":")))
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def delete_result(job_id: str) -> None:
    result_path(job_id).unlink(missing_ok=True)


def delete_old_results() -> None:
    """Delete files older than ``RESULT_MAX_AGE_DAYS`` from the results folder."""
    if not settings.RESULTS_DIR.is_dir():
        return
    cutoff = time.time() - settings.RESULT_MAX_AGE_DAYS * 86_400
    for path in settings.RESULTS_DIR.iterdir():
        try:
            if path.is_file() and path.stat().st_mtime < cutoff:
                path.unlink(missing_ok=True)
        except OSError:
            log.warning("Could not delete %s", path, exc_info=True)
