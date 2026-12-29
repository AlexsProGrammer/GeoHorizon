"""Prepared terrain (audit 2 plan 04): the same numbers, only faster."""

from __future__ import annotations

from types import SimpleNamespace

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from pyproj import CRS, Transformer
from rasterio.transform import from_origin
from shapely.geometry import LineString, MultiPolygon, Point, box

from app.engine import prepared, terrain_model
from app.engine.dsm_builder import build_dsm, forest_mask

UTM32 = CRS.from_epsg(25832)
TO_WGS84 = Transformer.from_crs(UTM32, "EPSG:4326", always_xy=True)
WEST, NORTH, CELL, SIZE = 500_000.0, 5_303_000.0, 10.0, 300
OBSTACLES = {"town.pbf": "o1"}


def _write_dem(path, data, *, cell=CELL, west=WEST, north=NORTH, crs="EPSG:25832"):
    with rasterio.open(
        path, "w", driver="GTiff", height=data.shape[0], width=data.shape[1], count=1,
        dtype="float32", crs=crs, nodata=-9999.0, transform=from_origin(west, north, cell, cell),
    ) as dst:
        dst.write(data.astype(np.float32), 1)


def _wgs84(geometry):
    from shapely.ops import transform

    return transform(TO_WGS84.transform, geometry)


def _scene(seed: int):
    """Overlapping buildings and vegetation, with and without known heights, thin ones too."""
    rng = np.random.default_rng(seed)

    def place():
        return WEST + rng.uniform(0, SIZE * CELL), NORTH - rng.uniform(0, SIZE * CELL)

    def height():
        return float(rng.choice([np.nan, 6.0, 12.192, 23.45, 41.0]))

    buildings, forests = [], []
    for _ in range(60):
        x, y = place()
        buildings.append((box(x, y, x + rng.uniform(8, 90), y + rng.uniform(8, 90)), height()))
    for _ in range(25):
        x, y = place()
        forests.append((Point(x, y).buffer(rng.uniform(30, 250)), height(), "forest"))
    for kind, width in (("hedge", 1.0), ("tree_row", 4.0), ("tree", 3.0), ("scrub", 30.0)):
        for _ in range(25):
            x, y = place()
            end = (x + rng.uniform(-700, 700), y + rng.uniform(-700, 700))
            shape = Point(x, y) if kind == "tree" else LineString([(x, y), end])
            forests.append((shape.buffer(width), height(), kind))
    # Exactly across block borders of 64 cells, along cell edges.
    edge_x, edge_y = WEST + 64 * CELL, NORTH - 128 * CELL
    buildings.append((box(edge_x - 40, edge_y - 40, edge_x + 40, edge_y + 40), 9.0))
    forests.append((LineString([(WEST, edge_y), (edge_x + 900, edge_y)]).buffer(1.0), 3.0, "hedge"))

    def frame(rows, *columns):
        return gpd.GeoDataFrame(
            {name: [row[i + 1] for row in rows] for i, name in enumerate(columns)},
            geometry=[MultiPolygon([_wgs84(row[0])]) for row in rows],
            crs="EPSG:4326",
        )

    return (
        frame(buildings, "estimated_height"),
        frame(forests, "estimated_height", "kind"),
    )


@pytest.fixture
def scene(tmp_path, monkeypatch, request):
    """A DEM with a gap, and obstacles that come from memory instead of PostGIS."""
    dem = np.random.default_rng(7).uniform(400, 600, (SIZE, SIZE))
    dem[40:60, 200:230] = -9999.0
    _write_dem(tmp_path / "dem.tif", dem)
    buildings, forests = _scene(getattr(request, "param", 0))

    def fetch(_db, area):
        return tuple(f[f.intersects(area)] for f in (buildings, forests))

    monkeypatch.setattr(prepared, "fetch_obstacles", fetch)
    monkeypatch.setattr(terrain_model, "fetch_obstacles", fetch)
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    return SimpleNamespace(folder=tmp_path, buildings=buildings, forests=forests)


class _Db:
    """Stands in for the session: the ``datasets`` table."""

    def __init__(self, rows, far=(), overrides=()):
        self.rows, self.far, self.overrides = rows, list(far), list(overrides)

    def execute(self, statement):
        self.asked = str(statement)
        return self

    def all(self):
        return self.overrides if "height_overrides" in self.asked else self.rows

    def scalars(self):
        return iter(self.far)


def _rows(elevation: dict, obstacles: dict = OBSTACLES):
    return [
        SimpleNamespace(filename=name, kind=kind, version=version)
        for kind, datasets in (("elevation", elevation), ("obstacles", obstacles))
        for name, version in datasets.items()
    ]


def _model(folder, db, tree=30.0, building=15.0, horizon_km=5.0, position=(501_500, 5_301_500)):
    lng, lat = TO_WGS84.transform(*position)
    return terrain_model.build_terrain_model(
        db, "dem.tif", Point(lng, lat), horizon_km, tree, building, processed_dir=folder
    )


@pytest.mark.parametrize("scene", [0, 1, 2], indirect=True)
@pytest.mark.parametrize("tree, building", [(30.0, 15.0), (17.35, 8.2), (0.0, 25.0), (25.0, 0.0)])
def test_prepared_obstacles_are_identical_to_the_direct_model(scene, tree, building):
    out = scene.folder / "obstacles.tif"
    prepared.write_obstacles(None, scene.folder / "dem.tif", out, block=64)

    with rasterio.open(scene.folder / "dem.tif") as src:
        dem = src.read(1).astype(np.float32)
        dem[dem == src.nodata] = np.nan
        transform = src.transform
    surface, buildings = build_dsm(
        dem, transform, scene.buildings, scene.forests, crs=UTM32,
        tree_height=tree, building_height=building,
    )
    dense = forest_mask(scene.forests, transform, dem.shape, UTM32)

    with rasterio.open(out) as src:
        known, flags = src.read()
    fast = prepared.compose(dem, known, flags, tree, building)

    np.testing.assert_array_equal(fast[0], surface)
    np.testing.assert_array_equal(fast[1], buildings)
    np.testing.assert_array_equal(fast[2], dense)


def test_the_terrain_model_uses_the_prepared_obstacles(scene, monkeypatch):
    db = _Db(_rows({"dem.tif": "v1"}))
    direct = _model(scene.folder, db)
    path = prepared.obstacles_path(scene.folder, "v1", prepared.obstacle_key(["o1"]))
    prepared.write_obstacles(None, scene.folder / "dem.tif", path, block=64)
    asked = []
    monkeypatch.setattr(terrain_model, "fetch_obstacles", lambda *a: asked.append(a))

    fast = _model(scene.folder, db)

    assert not asked
    np.testing.assert_array_equal(fast.surface.data, direct.surface.data)
    np.testing.assert_array_equal(fast.building_mask, direct.building_mask)
    np.testing.assert_array_equal(fast.forest_mask, direct.forest_mask)
    assert (fast.surface.x0, fast.surface.y0) == (direct.surface.x0, direct.surface.y0)


@pytest.mark.parametrize("rows", [
    _rows({"dem.tif": "v2"}),  # the elevation file was imported again
    _rows({"dem.tif": "v1"}, {"town.pbf": "o2"}),  # obstacles were imported again
    _rows({"dem.tif": "v1"}, {"town.pbf": "o1", "more.pbf": "o3"}),
])
def test_a_new_import_never_uses_an_old_prepared_file(scene, rows):
    old = prepared.obstacles_path(scene.folder, "v1", prepared.obstacle_key(["o1"]))
    old.parent.mkdir(parents=True)
    _write_dem(old, np.full((SIZE, SIZE), 1.0))  # would be read wrongly

    np.testing.assert_array_equal(
        _model(scene.folder, _Db(rows)).surface.data,
        _model(scene.folder, _Db(_rows({"dem.tif": "none"}, {}))).surface.data,
    )


def test_a_prepared_file_on_another_grid_is_ignored(scene):
    path = prepared.obstacles_path(scene.folder, "v1", prepared.obstacle_key(["o1"]))
    path.parent.mkdir(parents=True)
    _write_dem(path, np.full((10, 10), 1.0))

    assert _model(scene.folder, _Db(_rows({"dem.tif": "v1"}))).surface.data.shape == (SIZE, SIZE)


@pytest.mark.parametrize("cell", [5.0, 90.0])
def test_the_prepared_far_window_equals_the_direct_one(tmp_path, monkeypatch, cell):
    cells = int(6000 / cell)
    east, north = np.meshgrid(np.arange(cells) * cell, np.arange(cells) * cell)
    data = 500 + 80 * np.sin(east / 190) * np.cos(north / 270)
    data[:cells // 8, :cells // 5] = -9999.0
    # An origin that is not a multiple of 50 m.
    _write_dem(tmp_path / "dem.tif", data, cell=cell, west=498_013.0, north=5_304_517.0)
    empty = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(terrain_model, "fetch_obstacles", lambda *_: (empty, empty))
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    db = _Db(_rows({"dem.tif": "v1"}, {}))
    direct = _model(tmp_path, db)

    prepared.write_far(tmp_path / "dem.tif", prepared.far_path(tmp_path, "v1"))
    used = []
    real = prepared.copy_far
    monkeypatch.setattr(prepared, "copy_far", lambda *a: (used.append(1), real(*a))[1])
    fast = _model(tmp_path, db)

    assert used
    assert (fast.far.x0 % 50, fast.far.y0 % 50) == (0, 0)
    assert (fast.far.x0, fast.far.y0) == (direct.far.x0, direct.far.y0)
    np.testing.assert_allclose(fast.far.data, direct.far.data, atol=0.01, equal_nan=True)


def test_far_data_in_another_crs_is_converted_once(tmp_path, monkeypatch):
    _write_dem(tmp_path / "dem.tif", np.full((SIZE, SIZE), 500.0))
    # The same place in UTM 33N.
    x, y = Transformer.from_crs(UTM32, "EPSG:25833", always_xy=True).transform(501_500, 5_301_500)
    _write_dem(tmp_path / "far.tif", np.full((200, 200), 900.0), cell=100.0,
               west=x - 10_000, north=y + 10_000, crs="EPSG:25833")
    empty = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(terrain_model, "fetch_obstacles", lambda *_: (empty, empty))
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    db = _Db(_rows({"dem.tif": "v1", "far.tif": "f1"}, {}), far=["far.tif"])
    prepared.far_path(tmp_path, "v1").parent.mkdir()  # something was prepared before
    written = []
    real = prepared.write_far
    monkeypatch.setattr(prepared, "write_far", lambda *a, **k: (written.append(a), real(*a, **k))[1])

    first, second = _model(tmp_path, db), _model(tmp_path, db)

    assert len(written) == 1 and prepared.far_path(tmp_path, "f1", 25832).is_file()
    assert np.nanmax(first.far.data) == pytest.approx(900.0, abs=0.01)
    np.testing.assert_array_equal(first.far.data, second.far.data)


def test_stale_derived_files_are_removed(tmp_path):
    keep = [
        prepared.far_path(tmp_path, "v1"),
        prepared.far_path(tmp_path, "f1", 25832),
        prepared.obstacles_path(tmp_path, "v1", "key"),
    ]
    stale = [
        prepared.far_path(tmp_path, "old"),
        prepared.obstacles_path(tmp_path, "v1", "old-key"),
        prepared.obstacles_path(tmp_path, "old", "key"),
    ]
    other = tmp_path / "derived" / "notes.txt"
    cache = tmp_path / "terrain_cache"
    for path in [*keep, *stale, other, cache / "v1" / "a.png", cache / "old" / "a.png"]:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"x")

    prepared.remove_stale_files(tmp_path, cache, {"v1", "f1"}, "key")

    assert all(p.is_file() for p in [*keep, other, cache / "v1" / "a.png"])
    assert not any(p.exists() for p in [*stale, cache / "old"])
