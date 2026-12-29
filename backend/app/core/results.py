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

# Raise when a result gets other fields: older ones are then not used again.
RESULT_VERSION = 1


def request_key(kind: str, params: dict, versions: list[str]) -> str:
    """Equal for requests that must have equal results."""
    content = json.dumps(
        [kind, params, sorted(versions), ENGINE_VERSION, RESULT_VERSION], sort_keys=True, separators=(",", ":")
    )
    return hashlib.sha256(content.encode()).hexdigest()


def result_path(job_id: str) -> Path:
    return settings.RESULTS_DIR / f"{job_id}.json"


def layer_path(job_id: str, layer: str) -> Path:
    return settings.RESULTS_DIR / f"{job_id}.{layer}.bin"


def _write(path: Path, content: bytes) -> None:
    """Write under a temporary name, so a half-written file is never read."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.tmp")
    try:
        temporary.write_bytes(content)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def write_result(job_id: str, result: dict) -> None:
    _write(result_path(job_id), json.dumps(result, separators=(",", ":")).encode())


def write_layers(job_id: str, layers: dict) -> None:
    """One file per array of an area result."""
    for name, array in layers.items():
        _write(layer_path(job_id, name), array.tobytes())


def write_image(job_id: str, layer: str, png: bytes) -> None:
    _write(layer_path(job_id, layer), png)


def delete_result(job_id: str) -> None:
    result_path(job_id).unlink(missing_ok=True)
    for path in settings.RESULTS_DIR.glob(f"{job_id}.*.bin"):
        path.unlink(missing_ok=True)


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
