import logging
import shutil
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from geoalchemy2.shape import to_shape
from pydantic import BaseModel, ConfigDict, Field
from pyproj import CRS
from pyproj.exceptions import CRSError
from shapely.geometry import mapping
from sqlalchemy import delete, select

from app.core import jobs, settings
from app.core.db import SessionLocal, engine
from app.core.settings import IMPORT_DIR, PROCESSED_DIR
from app.engine import prepared
from app.engine.coverage import data_warnings
from app.models.gis import (
    Building,
    Dataset,
    Forest,
    HeightOverride,
    Place,
    Water,
    Way,
)
from app.worker import ingestion_tasks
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
    role: Literal["detail", "far", "surface"] | None = None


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
        ],
        "preparing": jobs.preparation_job(),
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
    folder = IMPORT_DIR if row.kind == "obstacles" else PROCESSED_DIR
    path = folder / row.filename
    return path.stat().st_size if path.is_file() else None


@router.get("/datasets")
def datasets(horizon_km: Annotated[float, Query(ge=5, le=200)] = 100.0):
    """The imported data, and what is missing for this check distance."""
    with SessionLocal() as session:
        rows = session.execute(select(Dataset).order_by(Dataset.filename)).scalars().all()
        return {
            "warnings": data_warnings(rows, horizon_km),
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


@router.delete("/datasets/{filename}")
def delete_dataset(filename: str):
    """Remove one imported file and everything made from it. The source stays."""
    if jobs.active_imports():
        raise HTTPException(status_code=409, detail="Wait until the running import is finished.")
    with SessionLocal() as session, session.begin():
        row = session.execute(
            select(Dataset).where(Dataset.filename == filename)
        ).scalar_one_or_none()
        if row is None:
            raise HTTPException(status_code=404, detail=f"Unknown dataset: {filename}")
        kind, version = row.kind, row.version
        if kind == "obstacles":
            for model in (Building, Forest, Way, Water, Place):
                session.execute(delete(model).where(model.source_file == filename))
        session.delete(row)

    # The name is one from the table, written by an import.
    if kind != "obstacles":
        for name in (filename, f"{filename}.aux.xml"):
            (PROCESSED_DIR / name).unlink(missing_ok=True)
        shutil.rmtree(settings.TERRAIN_CACHE_DIR / version, ignore_errors=True)
    _prepare_again()
    return {"deleted": filename}


def _prepare_again() -> None:
    """After a change of the data: remove what is outdated and write what is new."""
    try:
        if not jobs.calculation_running():
            prepared.remove_stale(engine, PROCESSED_DIR, settings.TERRAIN_CACHE_DIR)
    except Exception:
        log.warning("Could not remove prepared files", exc_info=True)
    ingestion_tasks.queue_preparation()


OsmType = Literal["node", "way", "relation"]


class HeightRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    height: Annotated[float, Field(ge=1, le=400)]


@router.put("/heights/{osm_type}/{osm_id}")
def set_height(osm_type: OsmType, osm_id: int, payload: HeightRequest):
    """Enter the height of one forest or building by hand."""
    with SessionLocal() as session, session.begin():
        if not any(
            session.execute(
                select(model.id).where(model.osm_type == osm_type, model.osm_id == osm_id).limit(1)
            ).first()
            for model in (Forest, Building)
        ):
            raise HTTPException(status_code=404, detail=f"Unknown object: {osm_type}/{osm_id}")
        session.merge(HeightOverride(osm_type=osm_type, osm_id=osm_id, height=payload.height))
    _prepare_again()
    return {"height": payload.height}


@router.delete("/heights/{osm_type}/{osm_id}")
def remove_height(osm_type: OsmType, osm_id: int):
    with SessionLocal() as session, session.begin():
        row = session.get(HeightOverride, (osm_type, osm_id))
        if row is None:
            raise HTTPException(status_code=404, detail="No height was entered for this object.")
        session.delete(row)
    _prepare_again()
    return {"height": None}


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
