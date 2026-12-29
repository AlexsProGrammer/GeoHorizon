"""API and background jobs (audit plan 04), with an in-memory Redis."""

from __future__ import annotations

import io
import json
import os
import time
import uuid
from types import SimpleNamespace

import fakeredis
import geopandas as gpd
import numpy as np
import pytest
from fastapi.testclient import TestClient
from geoalchemy2.shape import from_shape
from PIL import Image
from pyproj import Transformer
from shapely.geometry import box
from starlette.websockets import WebSocketDisconnect

from app import main, worker
from app.api import ingest, viewshed, ws
from app.core import jobs, results, settings
from app.engine import area_search, terrain_model
from app.engine.access import Access
from app.engine.geo import OutsideDatasetError
from app.engine.terrain_tiles import render_terrain_tile
from app.main import app
from app.worker import celery_app, viewshed_tasks
from tests import terrain
from tests.test_engine import _NoFarDatasets, _write
from tests.test_scenarios import UTM32

TO_WGS84 = Transformer.from_crs(UTM32, "EPSG:4326", always_xy=True)
X, Y = terrain.OBSERVER_X, terrain.OBSERVER_Y
LNG, LAT = TO_WGS84.transform(X, Y)
COVERAGE = box(*TO_WGS84.transform(X - 2000, Y - 2000), *TO_WGS84.transform(X + 2000, Y + 2000))


def square(half_m: float) -> dict:
    ring = [(X - half_m, Y - half_m), (X + half_m, Y - half_m), (X + half_m, Y + half_m),
            (X - half_m, Y + half_m), (X - half_m, Y - half_m)]
    return {"type": "Polygon", "coordinates": [[list(TO_WGS84.transform(*p)) for p in ring]]}


COMMON = {"dataset": "near.tif", "azimuth": 270, "fov": 40, "horizon_km": 5, "radius_km": 1}
POINT = {**COMMON, "lat": LAT, "lng": LNG}
AREA = {**COMMON, "search_area": square(200), "grid_step_m": 50}


class _Session(_NoFarDatasets):
    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


@pytest.fixture
def redis_server(monkeypatch):
    server = fakeredis.FakeServer()
    monkeypatch.setattr(jobs, "client", fakeredis.FakeRedis(server=server, decode_responses=True))
    monkeypatch.setattr(
        ws, "_client",
        lambda: fakeredis.FakeAsyncRedis(server=server, decode_responses=True),
    )
    return server


@pytest.fixture
def data(tmp_path, monkeypatch, redis_server):
    """A synthetic dataset: flat ground, no obstacles, no database."""
    processed = tmp_path / "processed"
    processed.mkdir()
    _write(processed / "near.tif", np.full((1200, 1200), 100.0), 10.0, X - 6000, Y + 6000)
    monkeypatch.setattr(settings, "PROCESSED_DIR", processed)
    monkeypatch.setattr(settings, "RESULTS_DIR", tmp_path / "results")
    monkeypatch.setattr(settings, "TERRAIN_CACHE_DIR", processed / "terrain_cache")

    row = SimpleNamespace(
        filename="near.tif", role="detail", crs="EPSG:25832", cell_size_m=10.0,
        coverage=from_shape(COVERAGE, srid=4326),
    )
    empty = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(viewshed, "_elevation_datasets", lambda _: [row])
    monkeypatch.setattr(viewshed, "coverage_warnings", lambda *_: [])
    monkeypatch.setattr(viewshed, "SessionLocal", _Session)
    monkeypatch.setattr(viewshed_tasks, "SessionLocal", _Session)
    nothing = np.empty(0, dtype=object)
    monkeypatch.setattr(
        viewshed_tasks, "load_access", lambda *_: Access(nothing, nothing, False, [])
    )
    monkeypatch.setattr(viewshed_tasks, "load_peaks", lambda *_: ([], False))
    monkeypatch.setattr(terrain_model, "fetch_obstacles", lambda *_: (empty, empty))
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    monkeypatch.setattr(celery_app.conf, "task_always_eager", True)
    monkeypatch.setattr(celery_app.control, "revoke", lambda *a, **k: None)
    return tmp_path


@pytest.fixture
def client(data):
    return TestClient(app)


@pytest.fixture
def queued(monkeypatch):
    """Collect submitted tasks instead of running them."""
    calls = []
    for task in (viewshed.run_area_search, viewshed.run_point_view, viewshed.run_sight_search):
        monkeypatch.setattr(task, "apply_async", lambda **kwargs: calls.append(kwargs))
    return calls


@pytest.mark.parametrize("final", [jobs.fail, jobs.cancel])
def test_a_final_state_cannot_be_overwritten(redis_server, final):
    job_id = jobs.create("area")
    assert jobs.update(job_id, 10, "Working")
    final(job_id, "broken") if final is jobs.fail else final(job_id)
    state = jobs.get(job_id)["state"]

    assert not jobs.finish(job_id)
    assert not jobs.update(job_id, 50, "Working")
    assert not jobs.touch(job_id)
    assert not jobs.cancel(job_id)
    assert jobs.get(job_id)["state"] == state != "SUCCESS"


def test_only_a_silent_running_job_is_stale(redis_server, monkeypatch):
    queued_job, running = jobs.create("area"), jobs.create("area")
    jobs.update(running, 10, "Working")

    assert jobs.current(running)["state"] == "RUNNING"
    later = time.time() + settings.JOB_STALE_S + 1
    monkeypatch.setattr(jobs.time, "time", lambda: later)

    assert jobs.current(queued_job)["state"] == "QUEUED"
    failed = jobs.current(running)
    assert failed["state"] == "FAILURE" and "stopped responding" in failed["error"]


@pytest.mark.parametrize(
    "error, message",
    [(OutsideDatasetError("No data here."), "No data here."), (KeyError("secret"), "worker log")],
)
def test_an_exception_fails_the_job(data, monkeypatch, error, message):
    def broken(*_args, **_kwargs):
        raise error

    monkeypatch.setattr(viewshed_tasks, "trace_skylines", broken)
    job_id = jobs.create("area")

    viewshed_tasks.run_area_search(job_id, viewshed.AreaSearchRequest(**AREA).model_dump())

    job = jobs.get(job_id)
    assert job["state"] == "FAILURE" and message in job["error"]
    assert "secret" not in job["error"]


def test_a_cancelled_queued_job_never_runs(data, monkeypatch):
    ran = []
    monkeypatch.setattr(viewshed_tasks, "build_terrain_model", lambda *a, **k: ran.append(1))
    job_id = jobs.create("area")
    jobs.cancel(job_id)

    viewshed_tasks.run_area_search(job_id, viewshed.AreaSearchRequest(**AREA).model_dump())

    assert not ran and jobs.get(job_id)["state"] == "CANCELLED"


def test_cancelling_a_running_job_stops_within_a_chunk(data, monkeypatch):
    job_id = jobs.create("area")
    traced = []
    real = area_search.trace_into

    def trace(*args):
        traced.append(1)
        if len(traced) == 5:
            jobs.cancel(job_id)
        real(*args)

    monkeypatch.setattr(area_search, "trace_into", trace)
    monkeypatch.setattr(settings, "VIEWSHED_THREADS", 1)

    viewshed_tasks.run_area_search(job_id, viewshed.AreaSearchRequest(**AREA).model_dump())

    assert len(traced) <= area_search.CANCEL_EVERY
    assert jobs.get(job_id)["state"] == "CANCELLED"
    assert not results.result_path(job_id).exists()


@pytest.mark.parametrize(
    "path, payload",
    [
        ("point", {**POINT, "lat": 91}),
        ("point", {**POINT, "lng": float("nan")}),
        ("point", {**POINT, "azimuth": 361}),
        ("point", {**POINT, "fov": 4}),
        ("point", {**POINT, "target_altitude_deg": 61}),
        ("point", {**POINT, "horizon_km": 201}),
        ("point", {**POINT, "radius_km": 0.1}),
        ("point", {**POINT, "observer_height": -1}),
        ("point", {**POINT, "tree_height": 101}),
        ("point", {**POINT, "display_spacing_m": 1}),
        ("point", {**POINT, "cog_path": "/data/x.tif"}),
        ("point", {**POINT, "dataset": "../x.tif"}),
        ("point", {**POINT, "dataset": "/vsicurl/http://example.org/x.tif"}),
        ("point", {**POINT, "dataset": "missing.tif"}),
        ("point", {**POINT, "lat": 10.0}),
        ("area-search", {**AREA, "grid_step_m": 4}),
        ("area-search", {**AREA, "search_area": {"type": "Point", "coordinates": [LNG, LAT]}}),
        ("area-search", {**AREA, "search_area": {"type": "Polygon", "coordinates": "x"}}),
        ("area-search", {**AREA, "search_area": {
            "type": "Polygon", "coordinates": [[[11, 47], [12, 48], [12, 47], [11, 48], [11, 47]]]}}),
        ("area-search", {**AREA, "search_area": {
            "type": "Polygon",
            "coordinates": [[[LNG + 0.001 * np.cos(a), LAT + 0.001 * np.sin(a)]
                             for a in np.linspace(0, 2 * np.pi, 503)]]}}),
        ("area-search", {**AREA, "search_area": square(21_000)}),
        ("area-search", {**AREA, "search_area": square(2000), "grid_step_m": 5}),
    ],
)
def test_invalid_requests_are_rejected_and_not_queued(client, queued, path, payload):
    response = client.post(
        f"/viewshed/{path}", content=json.dumps(payload),
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422, response.text
    assert not queued
    assert not jobs.client.keys("job:*")


def test_too_many_points_suggests_a_grid_step_that_fits(client, queued):
    payload = {**AREA, "search_area": square(2000), "grid_step_m": 5}

    detail = client.post("/viewshed/area-search", json=payload).json()["detail"]
    step = int(detail.split("at least ")[1].split(" m")[0])

    assert client.post("/viewshed/area-search", json={**payload, "grid_step_m": step}).status_code == 202


@pytest.mark.parametrize("path, payload", [("point", POINT), ("area-search", AREA)])
def test_end_to_end(client, path, payload):
    response = client.post(f"/viewshed/{path}", json=payload)
    assert response.status_code == 202
    task_id = response.json()["task_id"]

    status = client.get(f"/viewshed/status/{task_id}").json()
    assert (status["state"], status["progress"]) == ("SUCCESS", 100), status
    result = client.get(f"/viewshed/result/{task_id}").json()

    assert result["meta"]["settings"]["dataset"] == "near.tif"
    if path == "point":
        assert result["type"] == "PointView" and result["summary"]["score"] == 1.0
    else:
        assert result["meta"]["count"] == len(result["features"]) == 49
        assert result["features"][0]["properties"]["score"] == 1.0
    assert not list(settings.RESULTS_DIR.glob("*.tmp"))


def test_result_status_codes(client, queued):
    task_id = client.post("/viewshed/point", json=POINT).json()["task_id"]

    assert client.get(f"/viewshed/result/{task_id}").status_code == 409
    assert client.post(f"/viewshed/cancel/{task_id}").json()["state"] == "CANCELLED"
    assert client.get(f"/viewshed/result/{task_id}").status_code == 410
    for url in ("result", "status"):
        assert client.get(f"/viewshed/{url}/{uuid.uuid4()}").status_code == 404
        assert client.get(f"/viewshed/{url}/not-a-uuid").status_code == 422


def test_map_data(client):
    assert client.get("/viewshed/datasets").json()["datasets"][0]["filename"] == "near.tif"

    def elevation(lng, lat):
        return client.get("/viewshed/elevation", params={"lng": lng, "lat": lat}).json()

    assert elevation(LNG, LAT) == {"elevation": 100.0}
    assert elevation(0.0, 0.0) == {"elevation": None}
    assert client.get("/viewshed/terrain/missing.tif/1/0/0.png").status_code == 404


def test_terrain_tiles_have_no_cliffs_at_the_data_edge(data):
    zoom = 12
    size = 1 << zoom
    x = int((LNG + 180) / 360 * size)
    y = int((1 - np.arcsinh(np.tan(np.radians(LAT))) / np.pi) / 2 * size)

    png = render_terrain_tile(str(settings.PROCESSED_DIR / "near.tif"), x, y, zoom)

    rgb = np.asarray(Image.open(io.BytesIO(png)), dtype=np.int64)
    heights = (rgb[..., 0] * 65536 + rgb[..., 1] * 256 + rgb[..., 2]) * 0.1 - 10_000
    np.testing.assert_allclose(heights, 100.0, atol=0.2)


def test_old_results_are_deleted_and_nothing_else(data):
    settings.RESULTS_DIR.mkdir()
    old, new = settings.RESULTS_DIR / "old.json", settings.RESULTS_DIR / "new.json"
    elsewhere = settings.PROCESSED_DIR / "area_old.json"
    for path in (old, new, elsewhere):
        path.write_text("{}")
    for path in (old, elsewhere):
        os.utime(path, (0, 0))

    results.delete_old_results()

    assert not old.exists() and new.exists() and elsewhere.exists()


def test_websocket_sends_the_state_to_a_late_subscriber(client):
    job_id = jobs.create("area")
    jobs.update(job_id, 10, "Working")
    jobs.finish(job_id)

    with client.websocket_connect(f"/ws/progress/{job_id}") as socket:
        assert socket.receive_json()["state"] == "SUCCESS"
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 1000


@pytest.mark.parametrize("job_id", [str(uuid.uuid4()), "not-a-uuid"])
def test_websocket_rejects_unknown_jobs(client, job_id):
    with client.websocket_connect(f"/ws/progress/{job_id}") as socket:
        with pytest.raises(WebSocketDisconnect) as closed:
            socket.receive_json()

    assert closed.value.code == 4404


def test_websocket_forwards_updates_and_releases_redis_on_disconnect(client):
    job_id = jobs.create("area")

    def subscribers():
        return jobs.client.pubsub_numsub(jobs.channel(job_id))[0][1]

    with client.websocket_connect(f"/ws/progress/{job_id}") as socket:
        assert socket.receive_json()["state"] == "QUEUED"
        jobs.update(job_id, 40, "Working")
        assert socket.receive_json()["progress"] == 40
        assert subscribers() == 1
        socket.close()
        deadline = time.time() + 5
        while subscribers() and time.time() < deadline:
            time.sleep(0.05)
        assert subscribers() == 0


@pytest.mark.parametrize("fov", [40, 360])
def test_the_best_spots_are_calculated_again_finely(data, monkeypatch, fov):
    east, north = np.meshgrid(np.arange(1200), np.arange(1200))
    hills = 100.0 + 25.0 * np.sin(east / 17.0) * np.cos(north / 23.0)
    _write(settings.PROCESSED_DIR / "near.tif", hills, 10.0, X - 6000, Y + 6000)
    calls = []
    real = viewshed_tasks.score_points

    def spy(model, points, params, **kwargs):
        features = real(model, points, params, **kwargs)
        calls.append((kwargs.get("ray_step"), [dict(f["properties"]) for f in features], features))
        return features

    monkeypatch.setattr(viewshed_tasks, "score_points", spy)
    job_id = jobs.create("area")
    request = viewshed.AreaSearchRequest(**{**AREA, "fov": fov, "search_area": square(400)})

    viewshed_tasks.run_area_search(job_id, request.model_dump())

    result = json.loads(results.result_path(job_id).read_text())
    listed = sorted(set(result["best"]) | set(result["best_view"]))
    ((step, fine, fine_features),) = calls
    assert step == 0.5 and len(fine) == len(listed)
    for index, properties, feature in zip(listed, fine, fine_features):
        kept = result["features"][index]
        assert kept["geometry"] == feature["geometry"]
        added = {"path_distance_m", "score_range", "cell"}
        assert {k: v for k, v in kept["properties"].items() if k not in added} == properties
        assert "path_distance_m" in kept["properties"]


def test_the_speed_of_area_searches_is_remembered(client):
    def speed():
        return client.get("/viewshed/datasets").json()["limits"]["rays_per_s"]

    assert speed() is None
    client.post("/viewshed/area-search", json=AREA)
    assert speed() > 0

    jobs.client.set("speed:area", 1000.0)
    jobs.record_speed(3000.0)
    assert speed() == 2000.0


@pytest.mark.parametrize("kind, queue", [("point", "celery"), ("area", "celery"), ("import", "imports")])
def test_a_queued_job_says_whether_its_worker_is_there(redis_server, kind, queue):
    job_id = jobs.create(kind)
    assert jobs.current(job_id)["worker_available"] is False

    jobs.beat_worker([queue])

    assert jobs.current(job_id)["worker_available"] is True
    assert 0 < jobs.client.ttl(f"worker:{queue}") <= settings.WORKER_TTL_S
    jobs.update(job_id, 5, "Working")
    assert "worker_available" not in jobs.current(job_id)


def test_the_websocket_reports_a_worker_that_disappears(client, monkeypatch):
    monkeypatch.setattr(ws, "JOB_HEARTBEAT_S", 0.1)
    jobs.beat_worker(["celery"])
    job_id = jobs.create("area")

    with client.websocket_connect(f"/ws/progress/{job_id}") as socket:
        assert socket.receive_json()["worker_available"] is True
        jobs.forget_worker(["celery"])
        record = socket.receive_json()
        assert (record["state"], record["worker_available"]) == ("QUEUED", False)
        jobs.cancel(job_id)
        assert socket.receive_json()["state"] == "CANCELLED"


def test_health_needs_no_worker_and_status_reports_it(client, monkeypatch):
    class Database(_Session):
        def execute(self, *_):
            return None

    monkeypatch.setattr(main, "SessionLocal", Database)

    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/status").json() == {
        "database": True, "redis": True, "calculations": False, "imports": False,
    }
    jobs.beat_worker(["celery"])
    assert client.get("/status").json()["calculations"] is True
    assert client.get("/status").json()["imports"] is False


def test_imports_have_their_own_queue():
    def queue(name):
        route = celery_app.amqp.router.route({}, name)
        return route["queue"].name if "queue" in route else celery_app.conf.task_default_queue

    assert queue("ingestion.process_elevation_file") == "imports"
    assert queue("ingestion.process_vector_file") == "imports"
    assert queue("viewshed.point_view") == "celery"
    assert queue("viewshed.area_search") == "celery"


def test_a_missing_import_folder_is_empty(client, tmp_path, monkeypatch):
    monkeypatch.setattr(ingest, "IMPORT_DIR", tmp_path / "missing")

    assert client.get("/ingest/scan").json() == {"files": [], "preparing": None}


def test_the_cleanup_also_prunes_the_terrain_cache(data):
    settings.TERRAIN_CACHE_DIR.mkdir(parents=True)
    old, new = settings.TERRAIN_CACHE_DIR / "old.png", settings.TERRAIN_CACHE_DIR / "new.png"
    for path in (old, new):
        path.write_bytes(b"")
    os.utime(old, (0, 0))

    worker.clean_up()

    assert not old.exists() and new.exists()
