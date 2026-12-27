from pathlib import Path
from typing import Literal

from celery.result import AsyncResult
from fastapi import APIRouter, HTTPException
from geoalchemy2.shape import to_shape
from pydantic import BaseModel
from pyproj import CRS
from pyproj.exceptions import CRSError
from shapely.geometry import mapping
from sqlalchemy import select

from app.core.db import SessionLocal
from app.core.settings import IMPORT_DIR
from app.models.gis import Dataset
from app.worker import celery_app
from app.worker.ingestion_tasks import (
    SUPPORTED_EXTS,
    process_elevation_file,
    process_vector_file,
)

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
    return [
        path
        for path in sorted(IMPORT_DIR.iterdir())
        if path.is_file() and path.suffix.lower() in SUPPORTED_EXTS
    ]


@router.get("/scan")
async def scan():
    return {
        "files": [
            {"name": path.name, "type": _classify(path.name), "size": path.stat().st_size}
            for path in _importable()
        ]
    }


@router.post("/start")
async def start(payload: StartIngestRequest):
    # Matching against the scanned names rejects any path such as "../x.tif".
    path = next((p for p in _importable() if p.name == payload.filename), None)
    if path is None:
        raise HTTPException(status_code=404, detail=f"File not found: {payload.filename}")

    file_type = _classify(path.name)
    if file_type == "raster":
        if payload.crs is not None:
            try:
                CRS.from_user_input(payload.crs)
            except CRSError:
                raise HTTPException(status_code=400, detail=f"Unknown CRS: {payload.crs}")
        task = process_elevation_file.delay(
            str(path), crs=payload.crs, nodata=payload.nodata, role=payload.role
        )
    else:
        task = process_vector_file.delay(str(path))

    return {"task_id": task.id, "type": file_type}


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
                    "coverage": mapping(to_shape(row.coverage)),
                    "stats": row.stats,
                    "imported_at": row.imported_at.isoformat(),
                }
                for row in rows
            ]
        }


@router.get("/status/{task_id}")
async def status(task_id: str):
    result: AsyncResult = celery_app.AsyncResult(task_id)
    return {
        "task_id": task_id,
        "state": result.state,
        "result": result.result if result.successful() else None,
        "error": str(result.info) if result.failed() else None,
    }
