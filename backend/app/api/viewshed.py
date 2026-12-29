"""Viewshed API: submit, follow and cancel calculations; map data."""

from __future__ import annotations

import logging
import math
from typing import Annotated
from uuid import UUID

import numpy as np
import rasterio
import redis
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response
from geoalchemy2.shape import to_shape
from pyproj import Geod, Transformer
from shapely.geometry import Point, mapping, shape
from shapely.ops import transform as shp_transform
from sqlalchemy import select, text

from app.api.schemas import AreaSearchRequest, PointRequest, SightRequest
from app.core import jobs, settings
from app.core.db import SessionLocal
from app.core.results import delete_result, layer_path, request_key, result_path
from app.engine.coverage import coverage_warnings
from app.engine.geo import resolve_crs
from app.engine.skyline import LAYERS
from app.engine.terrain_tiles import render_terrain_tile
from app.models.gis import Dataset, data_versions
from app.worker import celery_app
from app.worker.viewshed_tasks import GROUND_LAYER, run_area_search, run_point_view, run_sight_search

log = logging.getLogger(__name__)

router = APIRouter(prefix="/viewshed", tags=["viewshed"])

# As far as the check distance of the other requests may reach.
MAX_SIGHT_M = 200_000.0

# Endpoints are plain ``def``: they read files, so they run in the thread pool.


def _invalid(message: str) -> HTTPException:
    return HTTPException(status_code=422, detail=message)


def _elevation_datasets(session) -> list[Dataset]:
    """Imported elevation datasets whose file exists, detail ones first."""
    rows = session.execute(
        select(Dataset)
        .where(Dataset.kind == "elevation")
        .order_by(Dataset.role, Dataset.filename)
    ).scalars()
    return [row for row in rows if (settings.PROCESSED_DIR / row.filename).is_file()]


def _dataset(session, name: str) -> Dataset:
    row = next((r for r in _elevation_datasets(session) if r.filename == name), None)
    if row is None:
        raise _invalid(f"Unknown elevation dataset: {name}")
    return row


def _check_area(dataset: Dataset, area, grid_step_m: float) -> None:
    """Reject areas that would need too much memory or time."""
    to_dem = Transformer.from_crs("EPSG:4326", resolve_crs(dataset.crs), always_xy=True)
    projected = shp_transform(to_dem.transform, area)
    west, south, east, north = projected.bounds
    side = settings.MAX_AREA_SIDE_M
    if east - west > side or north - south > side:
        raise _invalid(
            f"The search area is {(east - west) / 1000:.0f} × {(north - south) / 1000:.0f} km; "
            f"at most {side / 1000:.0f} × {side / 1000:.0f} km are allowed."
        )
    points = projected.area / grid_step_m**2
    if points > settings.MAX_AREA_POINTS:
        fitting = math.ceil(math.sqrt(projected.area / settings.MAX_AREA_POINTS))
        raise _invalid(
            f"About {points:,.0f} positions are too many (limit {settings.MAX_AREA_POINTS:,}). "
            f"Use a grid step of at least {fitting} m."
        )


def _finished(request: str) -> str | None:
    """A successful job for this request whose result is still there."""
    try:
        job_id = jobs.result_job(request)
        job = jobs.get(job_id) if job_id else None
    except redis.RedisError:
        return None
    if job is None or job["state"] != jobs.JobState.SUCCESS or not result_path(job_id).is_file():
        return None
    return job_id


def _submit(kind: str, task, params: dict, versions: list[str], warnings: list[dict]) -> dict:
    request = request_key(kind, params, versions)
    finished = _finished(request)
    if finished is not None:
        return {"task_id": finished, "warnings": warnings}
    job_id = jobs.create(kind)
    try:
        task.apply_async(args=[job_id, params, request], task_id=job_id)
    except Exception:
        log.exception("Could not queue job %s", job_id)
        jobs.fail(job_id, "The calculation could not be queued.")
        raise HTTPException(status_code=503, detail="The task queue is not available.")
    return {"task_id": job_id, "warnings": warnings}


@router.post("/point", status_code=202)
def point_view(payload: PointRequest):
    position = Point(payload.lng, payload.lat)
    with SessionLocal() as session:
        dataset = _dataset(session, payload.dataset)
        if not to_shape(dataset.coverage).intersects(position):
            raise _invalid("The position is outside the elevation data.")
        warnings = coverage_warnings(session, position)
        versions = data_versions(session)
    return _submit("point", run_point_view, payload.model_dump(), versions, warnings)


@router.post("/area-search", status_code=202)
def area_search(payload: AreaSearchRequest):
    area = shape(payload.search_area)
    with SessionLocal() as session:
        dataset = _dataset(session, payload.dataset)
        if not to_shape(dataset.coverage).intersects(area):
            raise _invalid("The search area is outside the elevation data.")
        _check_area(dataset, area, payload.grid_step_m)
        warnings = coverage_warnings(session, area)
        versions = data_versions(session)
    return _submit("area", run_area_search, payload.model_dump(), versions, warnings)


def _farthest_m(area, target: Point) -> float:
    """Distance from the target to the farthest corner of the area."""
    lngs, lats = zip(*area.exterior.coords)
    geodesic = Geod(ellps="WGS84")
    _, _, distances = geodesic.inv(
        [target.x] * len(lngs), [target.y] * len(lats), lngs, lats
    )
    return max(distances)


@router.post("/sight", status_code=202)
def sight_search(payload: SightRequest):
    area = shape(payload.search_area)
    target = Point(payload.target.lng, payload.target.lat)
    with SessionLocal() as session:
        dataset = _dataset(session, payload.dataset)
        if not to_shape(dataset.coverage).intersects(area):
            raise _invalid("The search area is outside the elevation data.")
        _check_area(dataset, area, payload.grid_step_m)
        usable = [dataset] + [row for row in _elevation_datasets(session) if row.role == "far"]
        if not any(to_shape(row.coverage).intersects(target) for row in usable):
            raise _invalid("The target is outside the elevation data.")
        if _farthest_m(area, target) > MAX_SIGHT_M:
            raise _invalid(f"The target is more than {MAX_SIGHT_M / 1000:.0f} km away.")
        warnings = coverage_warnings(session, area)
        versions = data_versions(session)
    return _submit("sight", run_sight_search, payload.model_dump(), versions, warnings)


def _job(job_id: UUID) -> dict:
    job = jobs.current(str(job_id))
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown task")
    return job


@router.get("/status/{task_id}")
def status(task_id: UUID):
    return _job(task_id)


def _finished_job(task_id: UUID) -> dict:
    """The job of a result that can be downloaded."""
    job = _job(task_id)
    if job["state"] in (jobs.JobState.FAILURE, jobs.JobState.CANCELLED):
        raise HTTPException(status_code=410, detail=job["error"] or "The calculation was cancelled.")
    if job["state"] != jobs.JobState.SUCCESS:
        raise HTTPException(status_code=409, detail="The calculation has not finished yet.")
    return job


def _result_file(path, media_type: str) -> FileResponse:
    if not path.is_file():
        raise HTTPException(status_code=404, detail="The result was deleted.")
    return FileResponse(path, media_type=media_type)


@router.get("/result/{task_id}")
def result(task_id: UUID):
    return _result_file(result_path(_finished_job(task_id)["id"]), "application/json")


@router.get("/result/{task_id}/layers/{layer}")
def result_layer(task_id: UUID, layer: str):
    """One array of an area result, as named in ``meta.layers``, or the image
    ``ground`` of a point result."""
    if layer not in LAYERS and layer != GROUND_LAYER:
        raise HTTPException(status_code=404, detail="No such layer")
    job = _finished_job(task_id)
    media_type = "image/png" if layer == GROUND_LAYER else "application/octet-stream"
    return _result_file(layer_path(job["id"], layer), media_type)


@router.post("/cancel/{task_id}")
def cancel(task_id: UUID):
    job = _job(task_id)
    if jobs.cancel(job["id"]):
        # No terminate: a running task checks the job state itself.
        try:
            celery_app.control.revoke(job["id"])
        except Exception:
            log.warning("Could not revoke %s", job["id"], exc_info=True)
        delete_result(job["id"])
    return _job(task_id)


def _area_speed() -> float | None:
    try:
        return jobs.area_speed()
    except redis.RedisError:
        log.warning("Could not read the calculation speed", exc_info=True)
        return None  # only an estimate, the datasets are needed more


@router.get("/datasets")
def datasets():
    """Elevation datasets, and the limits of an area search."""
    with SessionLocal() as session:
        return {
            "limits": {
                "max_area_points": settings.MAX_AREA_POINTS,
                "max_area_side_m": settings.MAX_AREA_SIDE_M,
                "rays_per_s": _area_speed(),
            },
            "datasets": [
                {
                    "filename": row.filename,
                    "role": row.role,
                    "crs": row.crs,
                    "cell_size_m": row.cell_size_m,
                    "coverage": mapping(to_shape(row.coverage)),
                    "bounds": list(to_shape(row.coverage).bounds),
                }
                for row in _elevation_datasets(session)
            ]
        }


def _sample(path, lng: float, lat: float) -> float | None:
    with rasterio.open(path) as src:
        to_dem = Transformer.from_crs("EPSG:4326", resolve_crs(src.crs), always_xy=True)
        row, col = src.index(*to_dem.transform(lng, lat))
        if not (0 <= row < src.height and 0 <= col < src.width):
            return None
        value = float(src.read(1, window=((row, row + 1), (col, col + 1)))[0, 0])
        missing = not np.isfinite(value) or (src.nodata is not None and value == src.nodata)
    return None if missing else value


@router.get("/elevation")
def elevation(lng: float, lat: float, dataset: str | None = None):
    """Ground elevation in metres, or ``null`` where there is no data."""
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        raise _invalid("The position is not a valid longitude/latitude.")
    with SessionLocal() as session:
        if dataset is not None:
            name = _dataset(session, dataset).filename
        else:
            rows = _elevation_datasets(session)
            if not rows:
                raise HTTPException(status_code=404, detail="No elevation dataset imported")
            name = rows[0].filename
    return {"elevation": _sample(settings.PROCESSED_DIR / name, lng, lat)}


PLACE_KINDS = ("city", "town", "village", "hamlet", "peak")  # most important first

_PLACES = text("""
    SELECT name, kind, ele, ST_X(geom) AS lng, ST_Y(geom) AS lat, osm_type, osm_id
    FROM places
    WHERE name ILIKE :contains
    ORDER BY name ILIKE :starts DESC, array_position(CAST(:kinds AS text[]), kind), name
    LIMIT :limit
""")


@router.get("/places")
def places(
    q: Annotated[str, Query(max_length=100)],
    limit: Annotated[int, Query(ge=1, le=50)] = 10,
):
    """Places and peaks whose name starts with ``q``, then those containing it."""
    term = q.strip()
    if not term or "\x00" in term:
        return {"places": []}
    term = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    with SessionLocal() as session:
        rows = session.execute(_PLACES, {
            "contains": f"%{term}%", "starts": f"{term}%", "kinds": list(PLACE_KINDS),
            # Some twice: overlapping files hold the same places.
            "limit": limit * 3,
        }).all()
    found = {}
    for row in rows:
        found.setdefault((row.osm_type, row.osm_id), {
            "name": row.name, "kind": row.kind, "ele": row.ele,
            "lng": row.lng, "lat": row.lat,
        })
    return {"places": list(found.values())[:limit]}


# Below this zoom a tile would hold too many objects to draw.
OBSTACLE_MIN_ZOOM = 12

_OBSTACLE_LAYER = """
    WITH tile AS (SELECT ST_TileEnvelope(:z, :x, :y) AS area)
    SELECT ST_AsMVT(shapes, '{layer}') FROM (
        SELECT ST_AsMVTGeom(ST_Transform(o.geom, 3857), tile.area) AS geom,
               COALESCE(h.height, o.estimated_height) AS height,
               h.height IS NOT NULL AS by_hand, o.osm_type, o.osm_id
        FROM {table} AS o
        CROSS JOIN tile
        LEFT JOIN height_overrides AS h ON h.osm_type = o.osm_type AND h.osm_id = o.osm_id
        WHERE o.geom && ST_Transform(tile.area, 4326)
    ) AS shapes
"""


@router.get("/obstacles/{z}/{x}/{y}.pbf")
def obstacle_tile(z: int, x: int, y: int):
    """Vector tile with the buildings and vegetation the calculation uses."""
    if not (OBSTACLE_MIN_ZOOM <= z <= 22 and 0 <= x < 1 << z and 0 <= y < 1 << z):
        raise HTTPException(status_code=404, detail="No such tile")
    with SessionLocal() as session:
        # A tile with several layers is the concatenation of one per layer.
        tile = b"".join(
            bytes(session.execute(
                text(_OBSTACLE_LAYER.format(layer=layer, table=table)), {"z": z, "x": x, "y": y}
            ).scalar() or b"")
            for layer, table in (("vegetation", "forests"), ("buildings", "buildings"))
        )
    return Response(
        content=tile, media_type="application/vnd.mapbox-vector-tile",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/terrain/{dataset}/{z}/{x}/{y}.png")
def terrain_tile(dataset: str, z: int, x: int, y: int):
    """Mapbox terrain-RGB PNG tile for MapLibre 3D terrain, cached on disk."""
    if not (0 <= z <= 22 and 0 <= x < 1 << z and 0 <= y < 1 << z):
        raise HTTPException(status_code=404, detail="No such tile")
    with SessionLocal() as session:
        rows = _elevation_datasets(session)
    selected = next((row for row in rows if row.filename == dataset), None)
    if selected is None:
        raise HTTPException(status_code=404, detail="Unknown elevation dataset")
    far = [
        str(settings.PROCESSED_DIR / row.filename)
        for row in sorted(rows, key=lambda r: r.cell_size_m or math.inf)
        if row.role == "far" and row.filename != dataset
    ]
    png = render_terrain_tile(
        str(settings.PROCESSED_DIR / dataset), x, y, z,
        # One folder per dataset version, so its tiles can be removed together.
        cache_dir=str(settings.TERRAIN_CACHE_DIR / selected.version), fill_paths=far,
    )
    if png is None:
        raise HTTPException(status_code=404, detail="Terrain tile could not be rendered")
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})
