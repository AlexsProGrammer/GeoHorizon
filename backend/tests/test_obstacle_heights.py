"""Measured and hand-entered obstacle heights, and certainty (audit 2 plan 05).

The ``db`` tests empty the tables of ``TEST_DATABASE_URL``.
"""

from __future__ import annotations

from dataclasses import replace
from types import SimpleNamespace

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from shapely.geometry import MultiPolygon, box
from sqlalchemy import text

from app.api.schemas import PointRequest
from app.engine import coverage, prepared, terrain_model
from app.engine.horizon import to_wgs84
from app.engine.sightlines import point_view
from app.models.gis import data_versions
from app.worker import raster_import, vector_import, viewshed_tasks
from tests import terrain
from tests.test_data_management import _row, api, town  # noqa: F401
from tests.test_api_jobs import redis_server  # noqa: F401
from tests.test_ingestion import db, db_engine  # noqa: F401
from tests.test_scenarios import UTM32, make_model
from tests.test_prepared import TO_WGS84, _Db, _rows, _wgs84
from tests.test_prepared import _write_dem as _write

# The observer, and a forest that starts 500 m east of it.
X, Y = 501_005.0, 5_301_495.0
# 12 km around the observer, more than the check distance of 5 km.
CELL, SIZE = 10.0, 1200
WEST, NORTH = X - 6005.0, Y + 6005.0
FOREST = box(X + 500, Y - 600, X + 800, Y + 600)
LNG, LAT = TO_WGS84.transform(X, Y)


def _write_dem(path, data, *, cell=CELL, west=WEST, north=NORTH):
    _write(path, data, cell=cell, west=west, north=north)


def _frame(shapes, **columns):
    return gpd.GeoDataFrame(
        columns, geometry=[MultiPolygon([_wgs84(s)]) for s in shapes], crs="EPSG:4326"
    )


def _cells(area, cell=CELL, size=SIZE):
    """A mask of the cells whose centre is in ``area``, a box."""
    west, south, east, north = area.bounds
    x = WEST + (np.arange(size) + 0.5) * cell
    y = NORTH - (np.arange(size) + 0.5) * cell
    return ((y > south) & (y < north))[:, None] & ((x > west) & (x < east))[None, :]


@pytest.fixture
def scene(tmp_path, monkeypatch):
    """Flat ground and a forest that OpenStreetMap knows without a height."""
    _write_dem(tmp_path / "dem.tif", np.full((SIZE, SIZE), 500.0))
    frames = SimpleNamespace(
        buildings=_frame([], estimated_height=[]),
        forests=_frame([FOREST], estimated_height=[np.nan], kind=["forest"]),
    )

    def fetch(_db, area):
        return tuple(f[f.intersects(area)] for f in (frames.buildings, frames.forests))

    monkeypatch.setattr(prepared, "fetch_obstacles", fetch)
    monkeypatch.setattr(terrain_model, "fetch_obstacles", fetch)
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    frames.folder = tmp_path
    return frames


def _surface(folder, heights, name="dom.tif", **grid):
    _write_dem(folder / name, 500.0 + heights, **grid)


def _db(surfaces=(), overrides=()):
    rows = _rows({"dem.tif": "v1"})
    rows += [SimpleNamespace(filename=n, kind="surface", version=f"s-{n}") for n in surfaces]
    return _Db(rows, overrides=overrides)


def _model(folder, database, tree=25.0, building=15.0):
    from shapely.geometry import Point

    return terrain_model.build_terrain_model(
        database, "dem.tif", Point(LNG, LAT), 5.0, tree, building, processed_dir=folder
    )


def _params(**changes):
    return PointRequest(
        dataset="dem.tif", azimuth=90, fov=40, horizon_km=5, radius_km=1, lat=LAT, lng=LNG,
        **changes,
    ).model_dump()


def _score(model):
    return point_view(model, LNG, LAT, _params())["summary"]["score"]


# --- measured heights -----------------------------------------------------------


def test_the_default_tree_height_is_25_m():
    assert _params()["tree_height"] == 25.0


def test_a_surface_model_replaces_the_guessed_height(scene):
    _surface(scene.folder, np.where(_cells(FOREST), 12.0, 0.0))

    guessed = _model(scene.folder, _db())
    measured = _model(scene.folder, _db(["dom.tif"]))

    assert _score(guessed) == 0.0  # 25 m trees at 500 m are above 2 degrees
    assert _score(measured) == 1.0  # 12 m trees are not
    assert np.nanmax(measured.surface.data) == pytest.approx(512.0, abs=0.05)
    for tree in (5.0, 40.0):  # the default no longer matters
        np.testing.assert_array_equal(
            _model(scene.folder, _db(["dom.tif"]), tree=tree).surface.data, measured.surface.data
        )


def test_outside_the_surface_model_nothing_changes(scene):
    # Only the northern half.
    _surface(scene.folder, np.zeros((SIZE // 2, SIZE)), name="dom.tif")

    guessed = _model(scene.folder, _db()).surface.data
    measured = _model(scene.folder, _db(["dom.tif"])).surface.data

    np.testing.assert_array_equal(measured[SIZE // 2:], guessed[SIZE // 2:])
    assert np.nanmax(measured[:SIZE // 2]) == 500.0 < np.nanmax(guessed[:SIZE // 2])


def test_a_forest_that_was_cut_down_does_not_block(scene):
    noise = np.full((SIZE, SIZE), 0.6)  # below 1 m is measurement noise
    _surface(scene.folder, noise)

    model = _model(scene.folder, _db(["dom.tif"]))

    assert _score(model) == 1.0
    np.testing.assert_array_equal(model.surface.data, model.terrain.data)


def test_a_single_tree_keeps_its_height_on_a_coarser_grid(scene):
    cells = 4800  # 2.5 m cells over the same 12 km
    heights = np.zeros((cells, cells))
    heights[2401, 2802] = 18.0  # one cell only
    _surface(scene.folder, heights, cell=2.5)

    model = _model(scene.folder, _db(["dom.tif"]))

    rise = model.surface.data - model.terrain.data
    assert np.count_nonzero(rise > 0) == 1
    assert rise.max() == pytest.approx(18.0, abs=0.05)


def test_a_measured_building_stays_a_building(scene):
    house = box(X + 100, Y - 20, X + 140, Y + 20)
    scene.buildings = _frame([house], estimated_height=[np.nan])
    _surface(scene.folder, np.where(_cells(house), 7.0, 0.0))

    model = _model(scene.folder, _db(["dom.tif"]), building=0.0)

    assert model.building_mask[_cells(house)].all()
    assert np.nanmax(model.surface.data) == pytest.approx(507.0, abs=0.05)


def test_prepared_obstacles_include_the_measured_heights(scene):
    _surface(scene.folder, np.where(_cells(FOREST), 12.0, 0.0), cell=CELL)
    database = _db(["dom.tif"])
    direct = _model(scene.folder, database)
    path = prepared.obstacles_path(
        scene.folder, "v1", prepared.load_index(database).obstacles_key
    )

    prepared.write_obstacles(
        None, scene.folder / "dem.tif", path, surfaces=[scene.folder / "dom.tif"], block=64
    )
    fast = _model(scene.folder, database)

    np.testing.assert_allclose(fast.surface.data, direct.surface.data, atol=0.01)
    np.testing.assert_array_equal(fast.flags, direct.flags)


def test_surfaces_and_overrides_change_the_name_of_the_prepared_file():
    plain = prepared.load_index(_db()).obstacles_key
    override = SimpleNamespace(osm_type="way", osm_id=1, height=9.0)

    keys = {
        plain,
        prepared.load_index(_db(["dom.tif"])).obstacles_key,
        prepared.load_index(_db(overrides=[override])).obstacles_key,
    }

    assert len(keys) == 3 and None not in keys


# --- certainty ---------------------------------------------------------------------


def _certainty(model, params):
    from app.engine.area_search import score_points

    points = [(X, Y)]
    features = score_points(model, points, params)
    viewshed_tasks._certainty("job", model, points, params, features, [0])
    return features[0]["properties"]


def test_a_spot_on_an_empty_plain_is_certain(scene, redis_server):  # noqa: F811
    scene.forests = _frame([], estimated_height=[], kind=[])

    properties = _certainty(_model(scene.folder, _db()), _params())

    assert properties["score_range"] == [1.0, 1.0]


def test_a_spot_that_depends_on_the_tree_height_says_so(scene, redis_server):  # noqa: F811
    # At 500 m and 2 degrees, the limit is at about 20 m.
    model = _model(scene.folder, _db(), tree=22.0)

    properties = _certainty(model, _params(tree_height=22.0))

    assert properties["score_range"] == [0.0, 1.0]
    assert properties["score"] == 0.0


def test_measured_trees_make_a_spot_certain(scene, redis_server):  # noqa: F811
    _surface(scene.folder, np.where(_cells(FOREST), 19.0, 0.0))
    model = _model(scene.folder, _db(["dom.tif"]), tree=20.0)

    low, high = _certainty(model, _params(tree_height=20.0))["score_range"]

    assert low == high


def test_the_certainty_leaves_the_model_as_it_was(scene, redis_server):  # noqa: F811
    model = _model(scene.folder, _db())
    before = model.surface.data.copy()

    _certainty(replace(model), _params())

    np.testing.assert_array_equal(model.surface.data, before)


# --- importing a surface model --------------------------------------------------------


@pytest.mark.parametrize("name, expected", [
    ("dom20.tif", True), ("merged_DOM.tif", True), ("area-dsm.vrt", True),
    ("domain.tif", False), ("freedom.tif", False), ("dgm1.tif", False),
])
def test_a_surface_model_is_recognised_by_its_name(name, expected):
    assert raster_import.named_like_surface(name) is expected


@pytest.mark.parametrize("offset, suspicious", [(0.0, False), (12.0, False), (47.0, True),
                                                (-4.0, True)])
def test_a_surface_in_another_height_system_is_reported(tmp_path, offset, suspicious):
    _write_dem(tmp_path / "dem.tif", np.full((SIZE, SIZE), 500.0))
    _write_dem(tmp_path / "dom.tif", np.full((SIZE, SIZE), 500.0 + offset))

    measured = raster_import.surface_offset(tmp_path / "dom.tif", [tmp_path / "dem.tif"])
    row = _row("surface", box(12, 47, 13, 48), role="surface", filename="dom_cog.tif")
    row.stats = {"height_offset_m": measured}
    codes = [w["code"] for w in coverage.data_warnings([row], 100.0)]

    assert measured == pytest.approx(offset, abs=0.01)
    assert codes == (["SURFACE_HEIGHTS_SUSPECT"] if suspicious else [])


def test_a_surface_model_beside_the_elevation_data_has_no_offset(tmp_path):
    _write_dem(tmp_path / "dem.tif", np.full((SIZE, SIZE), 500.0))
    _write_dem(tmp_path / "dom.tif", np.full((50, 50), 500.0), west=WEST + 100_000)

    assert raster_import.surface_offset(tmp_path / "dom.tif", [tmp_path / "dem.tif"]) is None


@pytest.mark.db
def test_a_surface_model_is_imported_but_not_calculated_on(api, db, tmp_path):  # noqa: F811
    _write_dem(tmp_path / "dem.tif", np.full((SIZE, SIZE), 500.0))
    _write_dem(tmp_path / "dom.tif", np.full((600, 600), 508.0), cell=5.0)
    out = tmp_path / "processed"
    with pytest.raises(ValueError, match="detailed elevation"):
        raster_import.import_elevation(db, tmp_path / "dom.tif", out)
    raster_import.import_elevation(db, tmp_path / "dem.tif", out)

    summary = raster_import.import_elevation(db, tmp_path / "dom.tif", out)

    assert summary["role"] == "surface"
    prepared.prepare_all(db, out)
    (file,) = (out / "derived").glob("obstacles_*.tif")
    with rasterio.open(file) as src:
        known, flags = src.read(window=((0, 300), (0, 300)))  # where the model is
    assert (flags & prepared.MEASURED).all()
    assert (known == 80).all()  # 8 m, in steps of 0.1 m
    listed = [d["filename"] for d in api.get("/viewshed/datasets").json()["datasets"]]
    assert listed == ["dem_cog.tif"]
    assert api.delete("/ingest/datasets/dom_cog.tif").status_code == 200
    assert not (out / "dom_cog.tif").exists()


@pytest.mark.db
def test_a_surface_model_with_large_cells_is_refused(db, tmp_path):  # noqa: F811
    _write_dem(tmp_path / "dom.tif", np.full((SIZE, SIZE), 508.0))

    with pytest.raises(ValueError, match="5 m"):
        raster_import.import_elevation(db, tmp_path / "dom.tif", tmp_path / "processed")


# --- heights entered by hand -----------------------------------------------------------


@pytest.mark.db
def test_a_height_by_hand_survives_a_new_import(api, db, town):  # noqa: F811
    from app.engine.dsm_builder import fetch_obstacles
    from sqlalchemy.orm import Session

    vector_import.import_obstacles(db, town / "town.pbf")
    with db.connect() as conn:
        osm_type, osm_id = conn.execute(
            text("SELECT osm_type, osm_id FROM forests LIMIT 1")
        ).one()
        area = conn.execute(text("SELECT ST_AsText(ST_Extent(geom)) FROM forests")).scalar()
    with Session(db) as session:
        before = data_versions(session)

    url = f"/ingest/heights/{osm_type}/{osm_id}"
    assert api.put(url, json={"height": 7.5}).status_code == 200
    vector_import.import_obstacles(db, town / "town.pbf")

    def heights():
        with Session(db) as session:
            _, forests = fetch_obstacles(session, area)
        return forests["estimated_height"].tolist()

    assert 7.5 in heights()
    with Session(db) as session:
        assert data_versions(session) != before
    assert api.delete(url).status_code == 200
    assert 7.5 not in heights()


@pytest.mark.db
@pytest.mark.parametrize("path, body, status", [
    ("way/999999999", {"height": 10}, 404),
    ("street/1", {"height": 10}, 422),
    ("way/1", {"height": 0}, 422),
    ("way/1", {"height": 500}, 422),
])
def test_bad_heights_are_rejected(api, db, town, path, body, status):  # noqa: F811
    vector_import.import_obstacles(db, town / "town.pbf")

    assert api.put(f"/ingest/heights/{path}", json=body).status_code == status


@pytest.mark.db
def test_the_obstacle_tile_names_objects_and_heights_by_hand(api, db, town):  # noqa: F811
    vector_import.import_obstacles(db, town / "town.pbf")
    with db.connect() as conn:
        osm_type, osm_id = conn.execute(text("SELECT osm_type, osm_id FROM forests LIMIT 1")).one()
    assert api.put(f"/ingest/heights/{osm_type}/{osm_id}", json={"height": 7.5}).status_code == 200
    # The zoom 14 tile of 12.025 E, 48.005 N.
    x, y = 8739, 5694

    response = api.get(f"/viewshed/obstacles/14/{x}/{y}.pbf")

    assert response.status_code == 200
    for name in (b"osm_id", b"osm_type", b"by_hand", b"height", b"vegetation"):
        assert name in response.content


def test_a_horizon_says_when_the_height_is_assumed():
    """An obstacle of unknown height is marked, a mapped one is not."""
    lng, lat = to_wgs84(UTM32, terrain.OBSERVER_X, terrain.OBSERVER_Y)
    shape = (terrain.SIZE, terrain.SIZE)
    known = np.zeros(shape, dtype=np.float32)
    flags = np.zeros(shape, dtype=np.uint16)
    centre = terrain.CENTRE
    flags[:, centre - 62:centre - 60] = prepared.VEGETATION_UNKNOWN  # west
    known = known.astype(np.uint16)
    known[:, centre + 60:centre + 62] = 200  # east, in decimetres
    flat, _ = terrain.flat()
    surface, mask, dense = prepared.compose(flat, known, flags, 25.0, 15.0)
    base = make_model((flat, surface))
    model = replace(base, known=known, flags=flags)

    horizon = point_view(model, lng, lat, _params())["horizon"]

    assert horizon[540]["assumed"] is True
    assert "assumed" not in horizon[180]
