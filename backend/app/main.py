from contextlib import asynccontextmanager

from alembic import command
from alembic.config import Config
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.ingest import router as ingest_router
from app.api.viewshed import router as viewshed_router
from app.api.ws import router as ws_router
from app.core.settings import TERRAIN_CACHE_DIR, TILES_DIR
from app.engine.terrain_tiles import prune_cache

TILES_DIR.mkdir(parents=True, exist_ok=True)


def run_migrations() -> None:
    cfg = Config("alembic.ini")
    cfg.set_main_option(
        "script_location", "/app/alembic"
    )
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    run_migrations()
    prune_cache(TERRAIN_CACHE_DIR)
    yield


app = FastAPI(title="GeoHorizon API", version="0.4.2", lifespan=lifespan)

@app.exception_handler(RequestValidationError)
async def invalid_request(_: Request, error: RequestValidationError):
    # Without the rejected input: a NaN in it cannot be written as JSON.
    detail = [{key: item[key] for key in ("type", "loc", "msg")} for item in error.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})


app.mount("/tiles", StaticFiles(directory=TILES_DIR), name="tiles")

app.include_router(ingest_router)
app.include_router(viewshed_router)
app.include_router(ws_router)


@app.get("/health")
async def health():
    return {"status": "ok"}