"""State of the background jobs, one Redis record per job."""

from __future__ import annotations

import json
import time
import uuid
from enum import StrEnum

import redis

from app.core.settings import (
    CALCULATION_QUEUE,
    IMPORT_QUEUE,
    IMPORT_STALE_S,
    JOB_STALE_S,
    JOB_TTL_S,
    REDIS_URL,
    WORKER_TTL_S,
)


class JobState(StrEnum):
    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    SUCCESS = "SUCCESS"
    FAILURE = "FAILURE"
    CANCELLED = "CANCELLED"


FINAL_STATES = frozenset({JobState.SUCCESS, JobState.FAILURE, JobState.CANCELLED})

client = redis.Redis.from_url(REDIS_URL, decode_responses=True)

# Check and write in one step, so a final state can never be overwritten.
# ARGV: changes, TTL, required state or "", only if not updated since or "".
_CHANGE = """
local raw = redis.call('GET', KEYS[1])
if not raw then return 0 end
local job = cjson.decode(raw)
if job.state == 'SUCCESS' or job.state == 'FAILURE' or job.state == 'CANCELLED' then return 0 end
if ARGV[3] ~= '' and job.state ~= ARGV[3] then return 0 end
if ARGV[4] ~= '' and job.updated_at >= tonumber(ARGV[4]) then return 0 end
for key, value in pairs(cjson.decode(ARGV[1])) do job[key] = value end
local out = cjson.encode(job)
redis.call('SET', KEYS[1], out, 'EX', ARGV[2])
redis.call('PUBLISH', KEYS[2], out)
return 1
"""


def key(job_id: str) -> str:
    return f"job:{job_id}"


def channel(job_id: str) -> str:
    return f"task_progress:{job_id}"


def _change(job_id: str, changes: dict, *, only_state: str = "", stale_before: float | str = "") -> bool:
    changes = {**changes, "updated_at": time.time()}
    return bool(client.eval(
        _CHANGE, 2, key(job_id), channel(job_id),
        json.dumps(changes), JOB_TTL_S, only_state, stale_before,
    ))


def create(kind: str) -> str:
    job_id = str(uuid.uuid4())
    now = time.time()
    record = json.dumps({
        "id": job_id, "kind": kind, "state": JobState.QUEUED, "progress": 0,
        "step": "Waiting for a free worker", "error": None,
        "created_at": now, "updated_at": now,
    })
    client.set(key(job_id), record, ex=JOB_TTL_S)
    client.publish(channel(job_id), record)
    return job_id


def update(job_id: str, progress: int, step: str) -> bool:
    """Mark the job as running. Ignored after a final state."""
    return _change(job_id, {"state": JobState.RUNNING, "progress": progress, "step": step})


def touch(job_id: str) -> bool:
    """Show that a running job is still alive."""
    return _change(job_id, {}, only_state=JobState.RUNNING)


def finish(job_id: str, result: dict | None = None) -> bool:
    """``result`` is a small summary kept in the record, not a result file."""
    changes = {"state": JobState.SUCCESS, "progress": 100, "step": "Complete"}
    if result is not None:
        changes["result"] = result
    return _change(job_id, changes)


def remember_import(filename: str, job_id: str) -> None:
    client.set(f"import:{filename}", job_id, ex=JOB_TTL_S)


def import_job(filename: str) -> dict | None:
    """The latest import job of a file in the import folder."""
    job_id = client.get(f"import:{filename}")
    return current(job_id) if job_id else None


def fail(job_id: str, message: str) -> bool:
    return _change(job_id, {"state": JobState.FAILURE, "step": "Failed", "error": message})


def cancel(job_id: str) -> bool:
    return _change(job_id, {"state": JobState.CANCELLED, "step": "Cancelled"})


def get(job_id: str) -> dict | None:
    raw = client.get(key(job_id))
    return json.loads(raw) if raw else None


def is_cancelled(job_id: str) -> bool:
    job = get(job_id)
    return job is not None and job["state"] == JobState.CANCELLED


def beat_worker(queues: list[str]) -> None:
    """Show that a worker is serving ``queues``."""
    for queue in queues:
        client.set(f"worker:{queue}", 1, ex=WORKER_TTL_S)


def forget_worker(queues: list[str]) -> None:
    for queue in queues:
        client.delete(f"worker:{queue}")


def worker_available(queue: str) -> bool:
    return bool(client.exists(f"worker:{queue}"))


def record_speed(rays_per_s: float) -> None:
    """Average with the speed so far, so one unusual search counts only half."""
    old = area_speed()
    client.set("speed:area", rays_per_s if old is None else (old + rays_per_s) / 2)


def area_speed() -> float | None:
    """Rays per second of the area searches so far."""
    raw = client.get("speed:area")
    return float(raw) if raw else None


def current(job_id: str) -> dict | None:
    """``get``, but a running job that stopped reporting is failed first.

    A killed worker cannot report its own failure. A queued job also says
    whether there is a worker to start it.
    """
    job = get(job_id)
    if job is not None and job["state"] == JobState.QUEUED:
        queue = IMPORT_QUEUE if job["kind"] == "import" else CALCULATION_QUEUE
        return {**job, "worker_available": worker_available(queue)}
    if job is None or job["state"] != JobState.RUNNING:
        return job
    cutoff = time.time() - (IMPORT_STALE_S if job["kind"] == "import" else JOB_STALE_S)
    if job["updated_at"] >= cutoff:
        return job
    _change(
        job_id,
        {
            "state": JobState.FAILURE, "step": "Failed",
            "error": "The calculation stopped responding. The worker may have been "
                     "stopped or run out of memory.",
        },
        only_state=JobState.RUNNING,
        stale_before=cutoff,
    )
    return get(job_id)
