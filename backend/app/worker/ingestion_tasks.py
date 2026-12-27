from pathlib import Path

from app.core.db import engine
from app.worker import celery_app
from app.worker.raster_import import import_elevation
from app.worker.vector_import import import_obstacles

PROCESSED_DIR = "/data/processed"
RASTER_EXTS = (".tif", ".vrt")
VECTOR_EXTS = (".pbf",)
SUPPORTED_EXTS = RASTER_EXTS + VECTOR_EXTS


@celery_app.task(bind=True, name="ingestion.process_elevation_file")
def process_elevation_file(
    self, file_path: str, crs: str | None = None, nodata: float | None = None, role: str | None = None
):
    if Path(file_path).suffix.lower() not in RASTER_EXTS:
        raise ValueError(f"Unsupported elevation file: {file_path}")
    return import_elevation(engine, Path(file_path), Path(PROCESSED_DIR), crs=crs, nodata=nodata, role=role)


@celery_app.task(bind=True, name="ingestion.process_vector_file")
def process_vector_file(self, file_path: str):
    if Path(file_path).suffix.lower() not in VECTOR_EXTS:
        raise ValueError(f"Unsupported vector file: {file_path}")
    return import_obstacles(engine, Path(file_path))
