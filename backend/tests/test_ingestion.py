"""Data import (audit plan 02).

The ``db`` tests need a throwaway PostGIS database; its tables are emptied:

    TEST_DATABASE_URL=postgresql://user:pass@localhost:5499/test pytest -m db
"""

from __future__ import annotations

import os
from pathlib import Path

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from pyproj import CRS
from rasterio.transform import from_origin
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from sqlalchemy import create_engine, text

from app.engine.geo import meridian_convergence, rowcol
from app.worker import raster_import, vector_import
from app.worker.osm_heights import obstacle_height, parse_height

BACKEND = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    "value, expected",
    [
        ("12", 12.0),
        ("12.5", 12.5),
        ("12 m", 12.0),
        ("40 ft", 12.192),
        ("400", 400.0),
        ("0.5", None),
        ("401", None),
        ("-3", None),
        ("12;14", None),
        ("tall", None),
        ("", None),
        (None, None),
        (float("nan"), None),
    ],
)
def test_parse_height(value, expected):
    assert parse_height(value) == (None if expected is None else pytest.approx(expected))


def test_obstacle_height_precedence():
    assert obstacle_height("building", "9", "5") == 9.0
    assert obstacle_height("building", None, "3") == 11.0
    assert obstacle_height("building", None, "0") is None
    assert obstacle_height("tree_row") == 15.0
    assert obstacle_height("hedge", "3") == 3.0
    assert obstacle_height("forest") is None


def test_rowcol_uses_the_containing_cell():
    transform = from_origin(0, 100, 10, 10)
    assert rowcol(transform, 9.9, 90.1) == (0, 0)
    assert rowcol(transform, -0.1, 100.1) == (-1, -1)


def test_meridian_convergence_east_of_the_central_meridian():
    assert meridian_convergence("EPSG:25832", 12.65, 47.84) == pytest.approx(2.71, abs=0.05)


def _frame(geometries, **columns):
    columns.setdefault("osm_type", ["way"] * len(geometries))
    columns.setdefault("id", list(range(1, len(geometries) + 1)))
    return gpd.GeoDataFrame(columns, geometry=geometries, crs="EPSG:4326")


def _square(lng, lat, size=0.001):
    return box(lng, lat, lng + size, lat + size)


def test_prepare_layer_repairs_shapes_and_reads_tags():
    bowtie = Polygon([(12.0, 48.0), (12.001, 48.001), (12.001, 48.0), (12.0, 48.001)])
    frame = _frame([bowtie], tags=['{"height": "6 m"}'])

    layer = vector_import.prepare_layer("forest", frame)

    assert layer.geometry.iloc[0].geom_type == "MultiPolygon"
    assert layer.geometry.is_valid.all()
    assert layer["estimated_height"].iloc[0] == 6.0


@pytest.mark.parametrize(
    "kind, geometry, half_width_m",
    [
        ("tree_row", LineString([(12.0, 48.0), (12.002, 48.0)]), 4.0),
        ("hedge", LineString([(12.0, 48.0), (12.002, 48.0)]), 1.0),
        ("tree", Point(12.0, 48.0), 3.0),
    ],
)
def test_prepare_layer_turns_lines_and_points_into_areas(kind, geometry, half_width_m):
    layer = vector_import.prepare_layer(kind, _frame([geometry]))

    source = gpd.GeoSeries([geometry], crs=4326)
    metric = source.estimate_utm_crs()
    length = source.to_crs(metric).length.iloc[0]
    expected = 2 * half_width_m * length + np.pi * half_width_m**2
    assert layer.to_crs(metric).area.iloc[0] == pytest.approx(expected, rel=0.05)


def test_closed_hedge_stays_a_ring():
    layer = vector_import.prepare_layer("hedge", _frame([_square(12.0, 48.0)]))

    assert not layer.geometry.iloc[0].contains(Point(12.0005, 48.0005))


def _write(path, data, crs="EPSG:25832", cell=5.0, origin=(754000.0, 5332000.0), nodata=None):
    with rasterio.open(
        path, "w", driver="GTiff", height=data.shape[0], width=data.shape[1], count=1,
        dtype="float32", crs=crs, transform=from_origin(*origin, cell, cell), nodata=nodata,
    ) as dst:
        dst.write(data.astype(np.float32), 1)


def _terrain_with_filler():
    data = np.full((200, 200), 500.0)
    data[:, :40] = 0.0  # unmarked filler
    data[100, 100] = -9999.0
    return data


class _NoDb:
    """Stands in for an engine when only the raster output matters."""

    def begin(self):
        import contextlib

        return contextlib.nullcontext(None)


@pytest.fixture
def no_db(monkeypatch):
    saved = []
    monkeypatch.setattr(raster_import, "upsert_dataset", lambda conn, **values: saved.append(values))
    return saved


def _import(tmp_path, data, write=None, **kwargs):
    source = tmp_path / "dem.tif"
    _write(source, data, **(write or {}))
    result = raster_import.import_elevation(_NoDb(), source, tmp_path / "out", **kwargs)
    with rasterio.open(result["output"]) as src:
        return result, src.read(1), src.nodata, CRS.from_user_input(src.crs), src.res


def test_inland_zeros_and_sentinels_become_missing(tmp_path, no_db):
    result, data, nodata, _, _ = _import(tmp_path, _terrain_with_filler())

    assert nodata == -9999.0
    assert np.all(data[:, :40] == -9999.0) and data[100, 100] == -9999.0
    assert not np.any(data == 0)
    assert result["zeros_treated_as_missing"] and result["role"] == "detail"
    assert no_db[0]["filename"] == "dem_cog.tif"
    assert no_db[0]["coverage"].bounds[0] > 12.0
    assert result["valid_fraction"] == pytest.approx(0.8, abs=0.01)


def test_coastal_zeros_stay_when_nodata_is_given(tmp_path, no_db):
    result, data, _, _, _ = _import(tmp_path, _terrain_with_filler(), nodata=-32768)

    assert np.all(data[:, :40] == 0.0)
    assert data[100, 100] == -9999.0
    assert not result["zeros_treated_as_missing"]


def test_zeros_near_sea_level_stay(tmp_path, no_db):
    data = _terrain_with_filler()
    data[data == 500.0] = 3.0

    _, out, _, _, _ = _import(tmp_path, data)

    assert np.all(out[:, :40] == 0.0)


def test_geographic_raster_is_reprojected_to_utm(tmp_path, no_db):
    write = dict(crs="EPSG:4326", cell=0.0005, origin=(12.6, 47.9))

    result, data, _, crs, res = _import(tmp_path, np.full((100, 100), 500.0), write)

    assert crs.to_epsg() == 32633 or crs.to_epsg() == 32632
    assert 30 < res[0] < 70
    assert np.all(np.isclose(data[data != -9999.0], 500.0))
    assert result["role"] == "far"


def test_crs_is_required_when_the_file_has_none(tmp_path, no_db):
    with pytest.raises(ValueError, match="coordinate system"):
        _import(tmp_path, np.full((10, 10), 500.0), dict(crs=None))


def test_failed_import_keeps_the_old_file(tmp_path, monkeypatch):
    out = tmp_path / "out"
    out.mkdir()
    (out / "dem_cog.tif").write_bytes(b"old")

    def fail(*args, **kwargs):
        raise RuntimeError("database down")

    monkeypatch.setattr(raster_import, "upsert_dataset", fail)

    with pytest.raises(RuntimeError):
        _import(tmp_path, np.full((10, 10), 500.0))

    assert (out / "dem_cog.tif").read_bytes() == b"old"
    assert list(out.iterdir()) == [out / "dem_cog.tif"]


# --- database ---------------------------------------------------------------


@pytest.fixture(scope="module")
def db_engine():
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is not set")
    from alembic import command
    from alembic.config import Config

    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("DATABASE_URL", url)
        config = Config(str(BACKEND / "alembic.ini"))
        config.set_main_option("script_location", str(BACKEND / "alembic"))
        command.upgrade(config, "head")
    engine = create_engine(url)
    yield engine
    engine.dispose()


@pytest.fixture
def db(db_engine):
    with db_engine.begin() as conn:
        conn.execute(text("TRUNCATE buildings, forests, ways, water, datasets"))
    return db_engine


@pytest.fixture
def extract(tmp_path, monkeypatch):
    """An extract with a multi-part building, a forest and a tree row."""
    building = MultiPolygon([_square(12.0, 48.0), _square(12.01, 48.0)])
    layers = {
        "building": _frame([building], osm_type=["relation"]),
        "forest": _frame([_square(12.02, 48.0, 0.01)]),
        "tree_row": _frame([LineString([(12.0, 48.01), (12.002, 48.01)])]),
    }
    monkeypatch.setattr(vector_import, "read_osm_layers", lambda path: layers)
    monkeypatch.setattr(vector_import, "header_bbox", lambda path: box(11.9, 47.9, 12.1, 48.1))
    return tmp_path / "town.pbf"


def _rows(engine, table):
    with engine.connect() as conn:
        return conn.execute(text(f"SELECT count(*) FROM {table}")).scalar()


@pytest.mark.db
def test_import_twice_keeps_row_counts(db, extract):
    first = vector_import.import_obstacles(db, extract)
    second = vector_import.import_obstacles(db, extract)

    assert first["counts"] == second["counts"]
    assert (_rows(db, "buildings"), _rows(db, "forests"), _rows(db, "datasets")) == (1, 2, 1)


@pytest.mark.db
def test_import_removes_rows_without_a_source_file(db, extract):
    with db.begin() as conn:
        conn.execute(text("INSERT INTO buildings (name) VALUES ('legacy')"))

    vector_import.import_obstacles(db, extract)

    assert _rows(db, "buildings") == 1


@pytest.mark.db
def test_failure_leaves_previous_data(db, extract, monkeypatch):
    vector_import.import_obstacles(db, extract)
    original = gpd.GeoDataFrame.to_postgis

    def fail_on_forests(self, name, *args, **kwargs):
        if name == "forests":
            raise RuntimeError("insert failed")
        return original(self, name, *args, **kwargs)

    monkeypatch.setattr(gpd.GeoDataFrame, "to_postgis", fail_on_forests)
    with pytest.raises(RuntimeError):
        vector_import.import_obstacles(db, extract)

    assert (_rows(db, "buildings"), _rows(db, "forests")) == (1, 2)


@pytest.mark.db
def test_imported_obstacles_are_read_back_with_coverage(db, extract):
    from sqlalchemy.orm import Session

    from app.engine.coverage import coverage_warnings
    from app.engine.dsm_builder import fetch_obstacles

    vector_import.import_obstacles(db, extract)

    with Session(db) as session:
        buildings, forests = fetch_obstacles(session, box(11.9, 47.9, 12.1, 48.1))
        codes = [
            [w["code"] for w in coverage_warnings(session, area)]
            for area in (_square(12.0, 48.0), box(12.0, 48.0, 12.5, 48.5), _square(13.0, 49.0))
        ]

    assert len(buildings) == 1 and sorted(forests["kind"]) == ["forest", "tree_row"]
    assert codes == [[], ["PARTIAL_OBSTACLE_DATA"], ["NO_OBSTACLE_DATA"]]


@pytest.mark.parametrize("name", ["../secret.tif", "/etc/passwd", "missing.pbf", "notes.txt"])
def test_start_accepts_only_scanned_names(tmp_path, monkeypatch, name):
    import asyncio

    from fastapi import HTTPException

    from app.api import ingest

    (tmp_path / "import").mkdir()
    (tmp_path / "import" / "notes.txt").write_text("x")
    (tmp_path / "secret.tif").write_text("x")
    monkeypatch.setattr(ingest, "IMPORT_DIR", tmp_path / "import")

    with pytest.raises(HTTPException) as error:
        asyncio.run(ingest.start(ingest.StartIngestRequest(filename=name)))

    assert error.value.status_code == 404
