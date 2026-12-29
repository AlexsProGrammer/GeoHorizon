"""Reuse, coverage, deletion and places (audit 2 plan 04).

The ``db`` tests empty the tables of ``TEST_DATABASE_URL``.
"""

from __future__ import annotations

import numpy as np
import pytest
from fastapi.testclient import TestClient
from geoalchemy2.shape import from_shape
from shapely.geometry import LineString, Point, box
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from app.api import ingest, viewshed
from app.core import jobs, settings
from app.engine import coverage
from app.main import app
from app.worker import ingestion_tasks, vector_import
from tests.test_api_jobs import AREA, POINT, client, data, queued, redis_server  # noqa: F401
from tests.test_ingestion import _frame, _square, db, db_engine  # noqa: F401

# --- finished results are used again ------------------------------------------


@pytest.fixture
def versions(monkeypatch):
    current = ["a1"]
    monkeypatch.setattr(viewshed, "data_versions", lambda _: list(current))
    monkeypatch.setattr(ingestion_tasks, "queue_preparation", lambda: None)
    from app.worker import viewshed_tasks

    monkeypatch.setattr(viewshed_tasks, "data_versions", lambda _: list(current))
    return current


@pytest.mark.parametrize("path, payload", [("point", POINT), ("area-search", AREA)])
def test_repeating_a_request_returns_the_same_job(client, versions, path, payload):  # noqa: F811
    def submit(body):
        response = client.post(f"/viewshed/{path}", json=body)
        assert response.status_code == 202
        return response.json()["task_id"]

    first = submit(payload)

    assert submit(payload) == first
    assert client.get(f"/viewshed/status/{first}").json()["state"] == "SUCCESS"
    assert submit({**payload, "tree_height": 12}) != first
    versions[:] = ["a2"]  # imported again
    assert submit(payload) != first


def test_a_deleted_or_unfinished_result_is_not_reused(client, versions, queued):  # noqa: F811
    def submit():
        return client.post("/viewshed/point", json=POINT).json()["task_id"]

    assert submit() != submit()  # running jobs are not joined
    assert len(queued) == 2


def test_a_result_is_not_remembered_when_the_data_changed_meanwhile(
    client, versions, monkeypatch  # noqa: F811
):
    from app.worker import viewshed_tasks

    real = viewshed_tasks.point_view

    def change_while_calculating(*args):
        versions[:] = ["a2"]
        return real(*args)

    monkeypatch.setattr(viewshed_tasks, "point_view", change_while_calculating)
    first = client.post("/viewshed/point", json=POINT).json()["task_id"]
    versions[:] = ["a1"]

    assert client.post("/viewshed/point", json=POINT).json()["task_id"] != first


# --- coverage of an OSM file ---------------------------------------------------


def test_an_l_shaped_extract_does_not_cover_the_missing_corner():
    points = [Point(12.005 + i * 0.015, 48.005) for i in range(20)]
    points += [Point(12.005, 48.005 + i * 0.015) for i in range(20)]

    covered = vector_import.cell_coverage(points, box(12.0, 48.0, 12.3, 48.3))

    assert covered.covers(box(12.006, 48.006, 12.28, 48.018))
    assert not covered.intersects(box(12.15, 48.15, 12.3, 48.3))


def test_a_lake_does_not_become_a_hole():
    lake = box(12.05, 48.05, 12.25, 48.25)
    shore = box(12.0, 48.0, 12.3, 48.3).difference(lake)

    covered = vector_import.cell_coverage([shore, lake], box(12.0, 48.0, 12.3, 48.3))

    assert covered.covers(box(12.01, 48.01, 12.29, 48.29))


def test_coverage_closes_small_gaps_and_stays_inside_the_header():
    roads = [LineString([(12.0, 48.01), (12.3, 48.01)]), LineString([(12.0, 48.07), (12.3, 48.07)])]
    header = box(12.0, 48.0, 12.2, 48.08)

    covered = vector_import.cell_coverage(roads, header)

    assert covered.covers(box(12.01, 48.01, 12.19, 48.07))  # a gap of two cells
    assert covered.difference(header.buffer(1e-6)).is_empty


POLY = """town
1
   1.200000E+01   4.800000E+01
   1.210000E+01   4.800000E+01
   1.210000E+01   4.810000E+01
   1.200000E+01   4.810000E+01
   1.200000E+01   4.800000E+01
END
!2
   12.04 48.04
   12.06 48.04
   12.06 48.06
   12.04 48.06
END
END
"""


@pytest.mark.parametrize("name", ["town.poly", "town.osm.poly"])
def test_a_poly_file_wins_over_the_objects(tmp_path, name):
    (tmp_path / name).write_text(POLY)

    covered = vector_import.extract_coverage(
        tmp_path / "town.osm.pbf", [Point(13.0, 49.0)], box(11.0, 47.0, 14.0, 50.0)
    )

    expected = box(12.0, 48.0, 12.1, 48.1).difference(box(12.04, 48.04, 12.06, 48.06))
    assert covered.symmetric_difference(expected).area < 1e-12


def test_a_broken_poly_file_is_reported(tmp_path):
    (tmp_path / "town.poly").write_text("town\n1\n 12 48\nEND\nEND\n")

    with pytest.raises(ValueError, match="town.poly"):
        vector_import.extract_coverage(tmp_path / "town.pbf", [Point(12, 48)], None)


# --- warnings about missing data ----------------------------------------------


def _row(kind, geometry, role=None, filename="dem.tif"):
    from types import SimpleNamespace

    return SimpleNamespace(
        kind=kind, role=role, filename=filename, crs="EPSG:25832",
        coverage=from_shape(geometry, srid=4326), stats=None,
    )


def test_missing_obstacles_and_far_terrain_are_reported():
    dem = _row("elevation", box(12.0, 48.0, 12.5, 48.3), "detail")
    small = _row("obstacles", box(12.0, 48.0, 12.1, 48.1))

    codes = {w["code"]: w["params"] for w in coverage.data_warnings([dem, small], 100.0)}

    assert codes["PARTLY_WITHOUT_OBSTACLES"]["percent"] < 90
    assert codes["NO_FAR_TERRAIN"]["horizon_km"] == 100

    far = _row("elevation", box(10.0, 46.0, 14.5, 50.3), "far", "far.tif")
    full = _row("obstacles", box(11.9, 47.9, 12.6, 48.4))

    assert coverage.data_warnings([dem, far, full], 100.0) == []


# --- names of places and dataset files ----------------------------------------


def test_places_are_read_from_nodes_and_areas():
    frame = _frame(
        [Point(12.0, 48.0), _square(12.1, 48.0), Point(12.2, 48.0), Point(12.3, 48.0)],
        name=["Altdorf", "Markt", "Gipfel", None],
        tags=['{"place": "village"}', '{"place": "town"}',
              '{"natural": "peak", "ele": "1669.5"}', '{"place": "hamlet"}'],
    )

    layer = vector_import.prepare_places(frame)

    assert list(layer["name"]) == ["Altdorf", "Markt", "Gipfel"]
    assert list(layer["kind"]) == ["village", "town", "peak"]
    assert layer["ele"].iloc[2] == pytest.approx(1669.5)
    assert set(layer.geometry.geom_type) == {"Point"}


def test_vrt_and_tif_of_one_name_are_stored_apart(tmp_path, monkeypatch):
    from app.worker.raster_import import output_name

    assert output_name(tmp_path / "area.tif") == "area_cog.tif"
    assert output_name(tmp_path / "area.VRT") == "area_vrt_cog.tif"


# --- with a database ------------------------------------------------------------


@pytest.fixture
def town(tmp_path, monkeypatch):
    def layers(path):
        offset = 0.0 if path.name == "town.pbf" else 0.5
        return {
            "building": _frame([_square(12.0 + offset, 48.0)]),
            "forest": _frame([_square(12.02 + offset, 48.0, 0.01)]),
            "way": _frame([LineString([(12.0 + offset, 48.0), (12.01 + offset, 48.0)])],
                          highway=["track"]),
            "water": _frame([_square(12.04 + offset, 48.0)]),
            "place": _frame(
                [Point(12.0 + offset, 48.0), Point(12.001 + offset, 48.0),
                 Point(12.002 + offset, 48.0), Point(12.003 + offset, 48.0)],
                name=["Traunwalchen", "Traunreut", "Obertraunau", "100% Traun_x"],
                tags=['{"place": "hamlet"}', '{"place": "town"}',
                      '{"place": "village"}', '{"natural": "peak"}'],
            ),
        }

    monkeypatch.setattr(vector_import, "read_osm_layers", layers)
    monkeypatch.setattr(vector_import, "header_bbox", lambda path: box(11.9, 47.9, 12.6, 48.1))
    return tmp_path


def _count(engine, table, source=None):
    where = "" if source is None else f" WHERE source_file = '{source}'"
    with engine.connect() as conn:
        return conn.execute(text(f"SELECT count(*) FROM {table}{where}")).scalar()


TABLES = ("buildings", "forests", "ways", "water", "places")


@pytest.fixture
def api(db, monkeypatch, redis_server, tmp_path):  # noqa: F811
    session = sessionmaker(bind=db)
    monkeypatch.setattr(ingest, "SessionLocal", session)
    monkeypatch.setattr(viewshed, "SessionLocal", session)
    monkeypatch.setattr(ingest, "engine", db)
    monkeypatch.setattr(settings, "PROCESSED_DIR", tmp_path / "processed")
    monkeypatch.setattr(ingest, "PROCESSED_DIR", tmp_path / "processed")
    monkeypatch.setattr(settings, "TERRAIN_CACHE_DIR", tmp_path / "processed" / "terrain_cache")
    monkeypatch.setattr(ingest, "IMPORT_DIR", tmp_path)
    preparations = []
    monkeypatch.setattr(ingestion_tasks, "queue_preparation", lambda: preparations.append(1))
    http = TestClient(app)
    http.queued_preparations = preparations
    return http


@pytest.mark.db
def test_every_import_gets_a_new_version(db, town):  # noqa: F811
    def version():
        with db.connect() as conn:
            return conn.execute(text("SELECT version FROM datasets")).scalar()

    vector_import.import_obstacles(db, town / "town.pbf")
    first = version()
    vector_import.import_obstacles(db, town / "town.pbf")

    assert first and version() != first


@pytest.mark.db
def test_delete_removes_exactly_one_files_rows(api, db, town):  # noqa: F811
    for name in ("town.pbf", "city.pbf"):
        (town / name).write_bytes(b"source")
        vector_import.import_obstacles(db, town / name)
    before = {table: _count(db, table, "city.pbf") for table in TABLES}

    assert api.delete("/ingest/datasets/town.pbf").status_code == 200

    assert {table: _count(db, table) for table in TABLES} == before
    assert all(before.values()) and _count(db, "datasets") == 1
    assert (town / "town.pbf").is_file()  # the source stays
    assert api.queued_preparations


@pytest.mark.db
def test_delete_removes_the_elevation_files(api, db, tmp_path):  # noqa: F811
    from app.engine import prepared
    from app.models.gis import upsert_dataset

    processed = tmp_path / "processed"
    cog = processed / "dem_cog.tif"
    with db.begin() as conn:
        upsert_dataset(conn, filename=cog.name, kind="elevation", role="detail",
                       crs="EPSG:25832", coverage=_multi(box(12, 48, 12.1, 48.1)))
        version = conn.execute(text("SELECT version FROM datasets")).scalar()
    far = prepared.far_path(processed, version)
    tile = processed / "terrain_cache" / version / "a.png"
    for path in (cog, far, tile):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")

    assert api.delete(f"/ingest/datasets/{cog.name}").status_code == 200

    assert not any(path.exists() for path in (cog, far, tile))


def _multi(polygon):
    from shapely.geometry import MultiPolygon

    return MultiPolygon([polygon])


@pytest.mark.db
def test_delete_is_refused_during_an_import(api, db, town):  # noqa: F811
    vector_import.import_obstacles(db, town / "town.pbf")
    jobs.remember_import("other.pbf", jobs.create("import"))

    assert api.delete("/ingest/datasets/town.pbf").status_code == 409
    assert _count(db, "datasets") == 1


@pytest.mark.db
@pytest.mark.parametrize("name", ["..%2Fx", "%2Fetc%2Fpasswd", "..", "missing.pbf"])
def test_delete_rejects_unknown_names(api, db, town, name):  # noqa: F811
    vector_import.import_obstacles(db, town / "town.pbf")

    assert api.delete(f"/ingest/datasets/{name}").status_code in (404, 405)
    assert _count(db, "datasets") == 1


@pytest.mark.db
def test_places_are_searched_by_name(api, db, town):  # noqa: F811
    vector_import.import_obstacles(db, town / "town.pbf")

    def names(q, **params):
        response = api.get("/viewshed/places", params={"q": q, **params})
        assert response.status_code == 200
        return [p["name"] for p in response.json()["places"]]

    # Starting with the text first, larger places first; then those containing it.
    assert names("traun") == ["Traunreut", "Traunwalchen", "Obertraunau", "100% Traun_x"]
    assert names("traun", limit=1) == ["Traunreut"]
    assert names("%") == ["100% Traun_x"]
    assert names("n_x") == ["100% Traun_x"]
    assert names("  ") == []
    place = api.get("/viewshed/places", params={"q": "Traunreut"}).json()["places"][0]
    assert (place["kind"], place["lng"], place["lat"]) == ("town", 12.001, 48.0)


@pytest.mark.db
def test_migration_down_and_up_on_a_filled_database(db, town, monkeypatch):  # noqa: F811
    from alembic import command
    from alembic.config import Config

    from tests.test_ingestion import BACKEND

    vector_import.import_obstacles(db, town / "town.pbf")
    monkeypatch.setenv("DATABASE_URL", db.url.render_as_string(hide_password=False))
    config = Config(str(BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND / "alembic"))

    command.downgrade(config, "c3d4e5f6a7b8")
    try:
        with db.connect() as conn:
            assert not conn.execute(text("SELECT to_regclass('places')")).scalar()
        assert _count(db, "datasets") == 1
    finally:
        command.upgrade(config, "head")

    with db.connect() as conn:
        assert len(conn.execute(text("SELECT version FROM datasets")).scalar()) == 32


@pytest.mark.db
def test_preparing_writes_the_files_once(db, tmp_path, town):  # noqa: F811
    from app.engine import prepared
    from app.worker.raster_import import import_elevation
    from tests.test_prepared import _write_dem

    vector_import.import_obstacles(db, town / "town.pbf")
    source = tmp_path / "dem.tif"
    _write_dem(source, np.full((400, 400), 500.0), cell=10.0, west=722_000.0, north=5_321_000.0)
    processed = tmp_path / "processed"
    import_elevation(db, source, processed)

    prepared.prepare_all(db, processed)
    files = {p.name: p.stat().st_mtime_ns for p in (processed / "derived").iterdir()}
    prepared.prepare_all(db, processed)

    assert sorted(name.split("_")[0] for name in files) == ["far", "obstacles"]
    assert files == {p.name: p.stat().st_mtime_ns for p in (processed / "derived").iterdir()}
