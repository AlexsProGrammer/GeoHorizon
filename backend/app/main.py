import logging
from contextlib import asynccontextmanager
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.api.favourites import router as favourites_router
from app.api.ingest import router as ingest_router
from app.api.viewshed import router as viewshed_router
from app.api.ws import router as ws_router
from app.core import jobs
from app.core.db import SessionLocal
from app.core.settings import (
    CALCULATION_QUEUE,
    IMPORT_QUEUE,
    TERRAIN_CACHE_DIR,
    TILES_DIR,
)
from app.engine.terrain_tiles import prune_cache
from app.worker.ingestion_tasks import queue_preparation

BACKEND_DIR = Path(__file__).resolve().parent.parent

TILES_DIR.mkdir(parents=True, exist_ok=True)


def run_migrations() -> None:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_migrations()
    prune_cache(TERRAIN_CACHE_DIR)
    # Data imported before an upgrade has no prepared files yet.
    queue_preparation()
    yield


app = FastAPI(title="GeoHorizon API", version="0.11.0", lifespan=lifespan)

@app.exception_handler(RequestValidationError)
async def invalid_request(_: Request, error: RequestValidationError):
    # Without the rejected input: a NaN in it cannot be written as JSON.
    detail = [{key: item[key] for key in ("type", "loc", "msg")} for item in error.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})


app.mount("/tiles", StaticFiles(directory=TILES_DIR), name="tiles")

app.include_router(favourites_router)
app.include_router(ingest_router)
app.include_router(viewshed_router)
app.include_router(ws_router)


@app.get("/health")
async def health():
    # Only the API itself: Docker starts the workers once this succeeds.
    return {"status": "ok"}


def _answers(check) -> bool:
    try:
        return bool(check())
    except Exception:
        logging.getLogger(__name__).warning("Status check failed", exc_info=True)
        return False


def _database() -> bool:
    with SessionLocal() as session:
        session.execute(text("SELECT 1"))
    return True


@app.get("/status")
def status():
    """Which parts of the service are there."""
    return {
        "database": _answers(_database),
        "redis": _answers(jobs.client.ping),
        "calculations": _answers(lambda: jobs.worker_available(CALCULATION_QUEUE)),
        "imports": _answers(lambda: jobs.worker_available(IMPORT_QUEUE)),
    }