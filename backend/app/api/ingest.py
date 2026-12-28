import logging
from pathlib import Path
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException
from geoalchemy2.shape import to_shape
from pydantic import BaseModel
from pyproj import CRS
from pyproj.exceptions import CRSError
from shapely.geometry import mapping
from sqlalchemy import select

from app.core import jobs
from app.core.db import SessionLocal
from app.core.settings import IMPORT_DIR, PROCESSED_DIR
from app.models.gis import Dataset
from app.worker.ingestion_tasks import (
    SUPPORTED_EXTS,
    process_elevation_file,
    process_vector_file,
)

log = logging.getLogger(__name__)

router = APIRouter(prefix="/ingest", tags=["ingest"])


class StartIngestRequest(BaseModel):
    filename: str
    # Elevation files only.
    crs: str | None = None
    nodata: float | None = None
    role: Literal["detail", "far"] | None = None


def _classify(name: str) -> str:
    return "vector" if Path(name).suffix.lower() == ".pbf" else "raster"


def _importable() -> list[Path]:
    if not IMPORT_DIR.is_dir():
        return []
    return [
        path
        for path in sorted(IMPORT_DIR.iterdir())
        if path.is_file() and path.suffix.lower() in SUPPORTED_EXTS
    ]


# Plain ``def``: the endpoints read files and Redis, so they run in the thread pool.


@router.get("/scan")
def scan():
    """Files in the import folder, each with its latest import job."""
    return {
        "files": [
            {
                "name": path.name,
                "type": _classify(path.name),
                "size": path.stat().st_size,
                "job": jobs.import_job(path.name),
            }
            for path in _importable()
        ]
    }


@router.post("/start")
def start(payload: StartIngestRequest):
    # Matching against the scanned names rejects any path such as "../x.tif".
    path = next((p for p in _importable() if p.name == payload.filename), None)
    if path is None:
        raise HTTPException(status_code=404, detail=f"File not found: {payload.filename}")

    file_type = _classify(path.name)
    options = {}
    if file_type == "raster":
        if payload.crs is not None:
            try:
                CRS.from_user_input(payload.crs)
            except CRSError:
                raise HTTPException(status_code=400, detail=f"Unknown CRS: {payload.crs}")
        options = {"crs": payload.crs, "nodata": payload.nodata, "role": payload.role}

    running = jobs.import_job(path.name)
    if running is not None and running["state"] not in jobs.FINAL_STATES:
        raise HTTPException(status_code=409, detail=f"{path.name} is already being imported.")

    task = process_elevation_file if file_type == "raster" else process_vector_file
    job_id = jobs.create("import")
    jobs.remember_import(path.name, job_id)
    try:
        task.apply_async(args=[job_id, str(path)], kwargs=options, task_id=job_id)
    except Exception:
        log.exception("Could not queue import %s", job_id)
        jobs.fail(job_id, "The import could not be queued.")
        raise HTTPException(status_code=503, detail="The task queue is not available.")
    return {"task_id": job_id, "type": file_type}


def _size_bytes(row: Dataset) -> int | None:
    folder = PROCESSED_DIR if row.kind == "elevation" else IMPORT_DIR
    path = folder / row.filename
    return path.stat().st_size if path.is_file() else None


@router.get("/datasets")
def datasets():
    with SessionLocal() as session:
        rows = session.execute(select(Dataset).order_by(Dataset.filename)).scalars().all()
        return {
            "datasets": [
                {
                    "filename": row.filename,
                    "kind": row.kind,
                    "role": row.role,
                    "crs": row.crs,
                    "cell_size_m": row.cell_size_m,
                    "size_bytes": _size_bytes(row),
                    "coverage": mapping(to_shape(row.coverage)),
                    "stats": row.stats,
                    "imported_at": row.imported_at.isoformat(),
                }
                for row in rows
            ]
        }


@router.get("/status/{task_id}")
def status(task_id: UUID):
    job = jobs.current(str(task_id))
    if job is None or job["kind"] != "import":
        raise HTTPException(status_code=404, detail="Unknown import")
    return {
        "task_id": job["id"],
        "state": job["state"],
        "progress": job["progress"],
        "step": job["step"],
        "result": job.get("result"),
        "error": job["error"],
        "worker_available": job.get("worker_available"),
    }
