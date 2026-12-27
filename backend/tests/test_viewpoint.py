"""Viewpoint features (audit plan 06)."""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon, box
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from app.api import ingest, viewshed
from app.core import jobs, settings
from app.engine import access
from app.engine.area_search import score_points
from app.engine.dsm_builder import forest_mask
from app.engine.ranking import best_spots
from app.engine.scoring import largest_blocked_deg
from app.engine.terrain_model import Grid, TerrainModel
from app.main import app
from app.worker import vector_import
from tests.test_api_jobs import AREA, client, data, redis_server  # noqa: F401
from tests.test_ingestion import _square, db, db_engine, extract  # noqa: F401
from tests.test_scenarios import UTM32

# --- best spots --------------------------------------------------------------


def _features(*values) -> list[dict]:
    """``(score, mean horizon)`` per position."""
    return [
        {"properties": {
            "score": score, "mean_horizon_deg": horizon, "ground_m": 1.0,
            "view_distance_km": float(i),
        }}
        for i, (score, horizon) in enumerate(values)
    ]


def _line(count: int, spacing: float) -> list[tuple]:
    return [(i * spacing, 0.0) for i in range(count)]


def test_best_spots_are_never_closer_than_the_minimum_distance():
    xy = _line(100, 50.0)
    chosen = best_spots(_features(*[(1.0, 0.0)] * 100), xy, 50.0)

    assert len(chosen) == 10
    gaps = [abs(xy[a][0] - xy[b][0]) for a in chosen for b in chosen if a != b]
    assert min(gaps) >= 200.0  # max(3 × 50 m, 200 m)


def test_the_minimum_distance_grows_with_the_grid_step():
    chosen = best_spots(_features(*[(1.0, 0.0)] * 10), _line(10, 100.0), 100.0)
    assert chosen == [0, 3, 6, 9]


def test_equal_scores_are_ordered_by_horizon_then_position():
    features = _features((0.5, 0.0), (0.9, 2.0), (0.9, 1.0), (0.9, 1.0))
    assert best_spots(features, _line(4, 1000.0), 50.0) == [2, 3, 1, 0]


def test_fewer_than_ten_positions_and_positions_without_a_score():
    features = _features((None, None), (0.0, 3.0), (None, None))
    assert best_spots(features, _line(3, 1000.0), 50.0) == [1]
    assert best_spots(_features((None, None)), _line(1, 1.0), 50.0) == []


def test_best_views_rank_by_view_distance():
    features = _features((0.0, 0.0), (None, 0.0), (1.0, 0.0))
    features[0]["properties"]["ground_m"] = None  # no elevation data
    assert best_spots(features, _line(3, 1000.0), 50.0, by="view_distance_km") == [2, 1]


# --- largest blocked section -------------------------------------------------


def _status(blocked) -> np.ndarray:
    return np.where(blocked, "blocked", "open")


def test_a_blocked_section_continues_across_north():
    azimuths = np.arange(720) * 0.5
    blocked = (azimuths < 10) | (azimuths >= 340) | ((azimuths >= 100) & (azimuths < 115))
    assert largest_blocked_deg(azimuths, _status(blocked)) == 30.0


def test_a_directional_view_does_not_join_its_edges():
    azimuths = np.linspace(-20, 20, 81) % 360
    offset = (azimuths + 180) % 360 - 180
    blocked = (offset <= -15) | (offset >= 17)
    assert largest_blocked_deg(azimuths, _status(blocked)) == 5.5


@pytest.mark.parametrize(
    "azimuths, width",
    [(np.arange(720) * 0.5, 360.0), (np.linspace(250, 290, 81), 40.0)],
)
def test_everything_or_nothing_blocked(azimuths, width):
    assert largest_blocked_deg(azimuths, _status(np.ones(azimuths.size, bool))) == width
    assert largest_blocked_deg(azimuths, _status(np.zeros(azimuths.size, bool))) == 0.0


# --- reachable positions -----------------------------------------------------


def _model() -> TerrainModel:
    """100 × 100 m: a building in the north-west cell, forest in the south-east."""
    grid = Grid(data=np.zeros((10, 10)), x0=0.0, y0=100.0, cell=10.0)
    building, forest = np.zeros((10, 10), bool), np.zeros((10, 10), bool)
    building[0, 0] = True
    forest[9, 9] = True
    return TerrainModel(grid, grid, building, grid, UTM32, [], forest)


def _access(has_data=True) -> access.Access:
    ways = np.array([LineString([(0, 50), (100, 50)])], dtype=object)
    water = np.array([box(40, 0, 60, 20)], dtype=object)
    return access.Access(ways, water, has_data, [])


POINTS = [(5, 95), (50, 10), (95, 5), (50, 52), (50, 90)]  # building, water, forest, path, far


def test_buildings_and_water_are_skipped_by_default():
    kept, distance, skipped = access.filter_positions(
        _model(), POINTS, _access(), skip_buildings_water=True, skip_dense_forest=False,
        max_path_distance_m=None,
    )
    assert kept == POINTS[2:]
    assert distance.tolist() == [45.0, 2.0, 40.0]
    assert skipped == {"buildings": 1, "water": 1}


def test_forest_and_path_distance_filters():
    kept, _, skipped = access.filter_positions(
        _model(), POINTS, _access(), skip_buildings_water=False, skip_dense_forest=True,
        max_path_distance_m=40,
    )
    assert kept == [(50, 10), (50, 52), (50, 90)]
    assert skipped == {"forest": 1, "path": 1}


def test_the_path_limit_is_ignored_without_path_data():
    nothing = np.empty(0, dtype=object)
    kept, distance, _ = access.filter_positions(
        _model(), POINTS, access.Access(nothing, nothing, False, []),
        skip_buildings_water=False, skip_dense_forest=False, max_path_distance_m=50,
    )
    assert kept == POINTS
    assert np.isnan(distance).all()


def test_only_dense_forest_is_in_the_forest_mask():
    cells = [Polygon([(0, 0), (10, 0), (10, 10), (0, 10)]), Polygon([(20, 0), (30, 0), (30, 10), (20, 10)])]
    frame = gpd.GeoDataFrame({"kind": ["forest", "scrub"]}, geometry=cells, crs=UTM32)
    from rasterio.transform import from_origin

    mask = forest_mask(frame, from_origin(0, 10, 10, 10), (1, 3), None)
    assert mask.tolist() == [[True, False, False]]


# --- area search result ------------------------------------------------------


def _area_result(client, **extra) -> dict:
    task_id = client.post("/viewshed/area-search", json={**AREA, **extra}).json()["task_id"]
    return client.get(f"/viewshed/result/{task_id}").json()


def test_the_area_result_lists_the_best_spots(client):
    result = _area_result(client)

    assert result["best"] and result["best_view"]
    assert all(0 <= i < len(result["features"]) for i in result["best"] + result["best_view"])
    properties = result["features"][0]["properties"]
    assert properties["largest_blocked_deg"] == 0.0
    assert properties["path_distance_m"] is None
    assert result["meta"]["skipped"] == {"buildings": 0, "water": 0}


@pytest.mark.parametrize("distance", [0, -5, 5000])
def test_a_path_distance_outside_the_range_is_refused(client, distance):
    response = client.post("/viewshed/area-search", json={**AREA, "max_path_distance_m": distance})
    assert response.status_code == 422


def test_an_area_without_any_usable_position(client, monkeypatch):
    nothing = np.empty(0, dtype=object)
    everywhere = access.Access(
        nothing, np.array([box(0, 0, 1e7, 1e7)], dtype=object), False, []
    )
    monkeypatch.setattr("app.worker.viewshed_tasks.load_access", lambda *_: everywhere)

    result = _area_result(client)

    assert result["features"] == [] and result["best"] == []
    assert result["meta"]["skipped"]["water"] > 0


# --- imports as jobs ---------------------------------------------------------


@pytest.fixture
def import_dir(tmp_path, monkeypatch, redis_server):  # noqa: F811
    (tmp_path / "town.pbf").write_bytes(b"x")
    monkeypatch.setattr(ingest, "IMPORT_DIR", tmp_path)
    return tmp_path


def _queue(monkeypatch) -> list:
    calls = []
    monkeypatch.setattr(ingest.process_vector_file, "apply_async", lambda **kw: calls.append(kw))
    return calls


def test_an_import_is_a_job_that_scan_reports(import_dir, monkeypatch):
    from app.worker import ingestion_tasks

    calls = _queue(monkeypatch)
    monkeypatch.setattr(
        ingestion_tasks, "import_obstacles", lambda *_, **__: {"counts": {"building": 3}}
    )
    client = TestClient(app)  # no lifespan: no database

    task_id = client.post("/ingest/start", json={"filename": "town.pbf"}).json()["task_id"]
    assert client.get("/ingest/scan").json()["files"][0]["job"]["state"] == "QUEUED"
    assert client.post("/ingest/start", json={"filename": "town.pbf"}).status_code == 409

    ingestion_tasks.process_vector_file(*calls[0]["args"])

    status = client.get(f"/ingest/status/{task_id}").json()
    assert status["state"] == "SUCCESS" and status["result"] == {"counts": {"building": 3}}
    assert client.post("/ingest/start", json={"filename": "town.pbf"}).status_code == 200


def test_a_failed_import_shows_its_reason(import_dir, monkeypatch):
    from app.worker import ingestion_tasks

    calls = _queue(monkeypatch)

    def broken(*_, **__):
        raise ValueError("No buildings found.")

    monkeypatch.setattr(ingestion_tasks, "import_obstacles", broken)
    client = TestClient(app)
    task_id = client.post("/ingest/start", json={"filename": "town.pbf"}).json()["task_id"]

    ingestion_tasks.process_vector_file(*calls[0]["args"])

    assert client.get(f"/ingest/status/{task_id}").json()["error"] == "No buildings found."


def test_an_import_may_be_silent_for_longer(redis_server, monkeypatch):  # noqa: F811
    job_id = jobs.create("import")
    jobs.update(job_id, 10, "Reading")
    later = jobs.time.time() + settings.JOB_STALE_S + 1
    monkeypatch.setattr(jobs.time, "time", lambda: later)

    assert jobs.current(job_id)["state"] == "RUNNING"


# --- ways, water and map tiles -----------------------------------------------


def test_ways_become_lines_with_a_class():
    frame = gpd.GeoDataFrame(
        {"highway": ["footway", "track"], "osm_type": ["way", "way"], "id": [1, 2]},
        geometry=[LineString([(12, 48), (12.01, 48)]), _square(12.0, 48.0)],
        crs=4326,
    )
    out = vector_import.prepare_access_layer("way", frame)

    assert out["road_class"].tolist() == ["path", "track"]
    assert set(out.geometry.geom_type) == {"MultiLineString"}


@pytest.fixture
def town(extract, monkeypatch):  # noqa: F811
    """The extract of the import tests, with a footpath and a pond."""
    layers = vector_import.read_osm_layers(extract)

    def one(geometry, **tags):
        return gpd.GeoDataFrame(
            {"osm_type": ["way"], "id": [9], **{k: [v] for k, v in tags.items()}},
            geometry=[geometry], crs=4326,
        )

    layers["way"] = one(LineString([(12.0, 48.0), (12.02, 48.0)]), highway="path")
    layers["water"] = one(_square(12.005, 48.005))
    monkeypatch.setattr(vector_import, "read_osm_layers", lambda path: layers)
    return extract


@pytest.mark.db
def test_ways_and_water_are_imported_and_read_back(db, town):  # noqa: F811
    vector_import.import_obstacles(db, town)
    summary = vector_import.import_obstacles(db, town)

    assert summary["counts"]["way"] == 1 and summary["counts"]["water"] == 1
    with sessionmaker(db)() as session:
        inside = access.load_access(session, box(11.99, 47.99, 12.03, 48.02), UTM32)
        outside = access.load_access(session, box(20.0, 50.0, 20.1, 50.1), UTM32)

    assert len(inside.ways) == 1 and len(inside.water) == 1 and inside.warnings == []
    x, y = Transformer.from_crs("EPSG:4326", UTM32, always_xy=True).transform(12.01, 48.0)
    assert access.path_distances(inside.ways, np.array([[x, y]]))[0] < 1.0
    assert not outside.has_data and outside.warnings[0]["code"] == "NO_PATH_DATA"


@pytest.mark.db
def test_the_obstacle_tile_holds_buildings_and_vegetation(db, town, monkeypatch):  # noqa: F811
    vector_import.import_obstacles(db, town)
    monkeypatch.setattr(viewshed, "SessionLocal", sessionmaker(db))
    client = TestClient(app)
    zoom = 14
    x = int((12.0 + 180) / 360 * 2**zoom)
    y = int((1 - np.arcsinh(np.tan(np.radians(48.0))) / np.pi) / 2 * 2**zoom)

    tile = client.get(f"/viewshed/obstacles/{zoom}/{x}/{y}.pbf")

    assert tile.status_code == 200
    assert b"buildings" in tile.content and b"height" in tile.content
    assert client.get("/viewshed/obstacles/5/1/1.pbf").status_code == 404
    assert client.get(f"/viewshed/obstacles/{zoom}/0/0.pbf").content == b""
