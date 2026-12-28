"""WebSocket router for real-time job updates."""

from __future__ import annotations

import asyncio
import json
import logging
from uuid import UUID

import redis.asyncio as redis
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core import jobs
from app.core.settings import JOB_HEARTBEAT_S, REDIS_URL

log = logging.getLogger(__name__)

router = APIRouter()

UNKNOWN_JOB = 4404


def _client() -> redis.Redis:
    return redis.from_url(REDIS_URL, decode_responses=True)


async def _forward(websocket: WebSocket, pubsub, job_id: str, available: bool | None) -> None:
    """Send updates until the job reaches a final state.

    ``available`` is what the client was last told about the worker of a queued job.
    """
    loop = asyncio.get_running_loop()
    next_check = loop.time() + JOB_HEARTBEAT_S
    while True:
        message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
        if message is not None:
            await websocket.send_text(message["data"])
            if json.loads(message["data"])["state"] in jobs.FINAL_STATES:
                return
        if loop.time() >= next_check:
            next_check = loop.time() + JOB_HEARTBEAT_S
            # Fails a job whose worker died; the failure arrives as an update.
            job = await asyncio.to_thread(jobs.current, job_id)
            if job is None:
                return
            # A worker that comes or goes changes no job record, so it is sent here.
            if job.get("worker_available", available) != available:
                available = job["worker_available"]
                await websocket.send_text(json.dumps(job))


async def _until_disconnect(websocket: WebSocket) -> None:
    while (await websocket.receive())["type"] != "websocket.disconnect":
        pass


@router.websocket("/ws/progress/{task_id}")
async def progress_ws(websocket: WebSocket, task_id: str):
    """Send the current job record, then every change of it."""
    await websocket.accept()
    try:
        job_id = str(UUID(task_id))
    except ValueError:
        await websocket.close(code=UNKNOWN_JOB)
        return

    client = _client()
    pubsub = client.pubsub()
    pending: set[asyncio.Task] = set()
    try:
        # Subscribe before reading, so no update can fall between the two.
        await pubsub.subscribe(jobs.channel(job_id))
        job = await asyncio.to_thread(jobs.current, job_id)
        if job is None:
            await websocket.close(code=UNKNOWN_JOB)
            return
        await websocket.send_text(json.dumps(job))
        if job["state"] not in jobs.FINAL_STATES:
            forward = asyncio.create_task(_forward(websocket, pubsub, job_id, job.get("worker_available")))
            listen = asyncio.create_task(_until_disconnect(websocket))
            pending = {forward, listen}
            done, _ = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
            if listen in done:
                return
        await websocket.close(code=1000)
    except WebSocketDisconnect:
        pass
    finally:
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)
        try:
            await pubsub.unsubscribe()
            await pubsub.aclose()
            await client.aclose()
        except Exception:
            log.warning("Could not close the Redis connection", exc_info=True)
