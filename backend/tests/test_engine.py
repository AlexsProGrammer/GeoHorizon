"""Terrain model loading, area search and point result (audit plan 03)."""

from __future__ import annotations

import math

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from pyproj import Transformer
from rasterio.transform import Affine, from_origin
from shapely.geometry import Point, Polygon

from app.core import settings
from app.engine import area_search, terrain_model
from app.engine.area_search import SearchCancelled, score_points, trace_skylines
from app.engine.geo import OutsideDatasetError
from app.engine.horizon import to_wgs84, view_azimuths
from app.engine.sightlines import point_view, ring_rays
from app.worker.raster_import import _check_grid
from tests import terrain
from tests.test_scenarios import UTM32, make_model

PARAMS = {
    "azimuth": 270.0, "fov": 40.0, "target_altitude_deg": 2.0, "horizon_km": 1.5,
    "radius_km": 1.0, "observer_height": 1.8,
}


def grid_points(count: int) -> list[tuple]:
    rng = np.random.default_rng(2)
    offsets = rng.uniform(-300.0, 300.0, size=(count, 2))
    return [(terrain.OBSERVER_X + e, terrain.OBSERVER_Y + n) for e, n in offsets]


def trace(model, points, **kwargs):
    return trace_skylines(
        model, points, horizon_m=1500.0, view_m=1000.0, observer_height=1.8, **kwargs
    )


def test_thread_count_and_block_size_do_not_change_the_result():
    model = make_model(terrain.random_hills(seed=3))
    points = grid_points(400)
    progress = []

    one = trace(model, points, threads=1)
    eight = trace(model, points, threads=8, on_progress=lambda *p: progress.append(p))

    assert all(np.array_equal(one[name], eight[name]) for name in one)
    assert [done for done, _ in progress] == sorted(done for done, _ in progress)
    assert progress[-1] == (400, 400)
    params = {**PARAMS, "fov": 360.0}
    assert score_points(model, points, params, threads=1) == score_points(
        model, points, params, threads=8
    )


def test_cancelling_stops_within_one_chunk(monkeypatch):
    model = make_model(terrain.flat())
    traced = []
    real = area_search.trace_into
    monkeypatch.setattr(area_search, "trace_into", lambda *a: (traced.append(1), real(*a)))
    cancelled = []

    with pytest.raises(SearchCancelled):
        trace(
            model, grid_points(1000), threads=1,
            on_progress=lambda *_: cancelled.append(True),
            is_cancelled=lambda: bool(cancelled),
        )

    assert len(traced) <= 2 * area_search.CHUNK


def test_a_position_without_data_has_no_score():
    model = make_model(terrain.flat())

    (feature,) = score_points(model, [(terrain.X0 - 100.0, terrain.OBSERVER_Y)], PARAMS)

    assert feature["properties"]["score"] is None
    assert feature["properties"]["eye_m"] is None


@pytest.mark.parametrize("full_circle", [True, False])
@pytest.mark.parametrize("distance_m", [100.0, 500.0, 2000.0])
def test_dots_on_a_ring_are_about_the_spacing_apart(distance_m, full_circle):
    spacing = 50.0
    rays = 720 if full_circle else 721
    kept = ring_rays(rays, distance_m, spacing, full_circle)
    gaps = np.diff(np.append(kept, kept[0] + rays) if full_circle else kept)
    arcs = gaps * distance_m * math.radians(0.5)

    assert np.all((arcs >= 0.5 * spacing) & (arcs <= 2.0 * spacing))


def test_point_view_and_dot_spacing():
    model = make_model(terrain.random_hills(seed=4))
    lng, lat = to_wgs84(UTM32, terrain.OBSERVER_X, terrain.OBSERVER_Y)

    def view(spacing):
        return point_view(
            model, lng, lat, {**PARAMS, "include_dots": True, "display_spacing_m": spacing}
        )

    fine, coarse = view(50.0), view(100.0)

    assert fine["summary"] == coarse["summary"]
    assert fine["horizon"] == coarse["horizon"]
    assert len(fine["horizon"]) == 720
    assert fine["meta"]["warnings"] == []

    def states(result):
        return {
            (f["properties"]["azimuth"], f["properties"]["distance_m"]): f["properties"]["state"]
            for f in result["samples"]["features"]
        }

    fine_states, coarse_states = states(fine), states(coarse)
    shared = fine_states.keys() & coarse_states.keys()
    assert shared
    assert all(fine_states[key] == coarse_states[key] for key in shared)


def test_point_outside_the_data_is_rejected():
    model = make_model(terrain.flat())
    lng, lat = to_wgs84(UTM32, terrain.X0 - 100.0, terrain.OBSERVER_Y)

    with pytest.raises(OutsideDatasetError):
        point_view(model, lng, lat, PARAMS)


def _write(path, data, cell, west, north):
    with rasterio.open(
        path, "w", driver="GTiff", height=data.shape[0], width=data.shape[1], count=1,
        dtype="float32", crs="EPSG:25832", nodata=-9999.0,
        transform=from_origin(west, north, cell, cell),
    ) as dst:
        dst.write(data.astype(np.float32), 1)


class _NoFarDatasets:
    """Stands in for the session: only the query for ``far`` datasets reaches it."""

    def __init__(self, names=()):
        self.names = list(names)

    def execute(self, _statement):
        return self

    def scalars(self):
        return iter(self.names)

    def all(self):
        return []


def test_build_terrain_model_fills_the_horizon_from_far_data(tmp_path, monkeypatch):
    x, y = terrain.OBSERVER_X, terrain.OBSERVER_Y
    _write(tmp_path / "near.tif", np.full((200, 200), 100.0), 10.0, x - 1000, y + 1000)
    _write(tmp_path / "far.tif", np.full((200, 200), 500.0), 100.0, x - 10_000, y + 10_000)
    empty = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(terrain_model, "fetch_obstacles", lambda *_: (empty, empty))
    monkeypatch.setattr(terrain_model, "coverage_warnings", lambda *_: [])
    lng, lat = Transformer.from_crs(UTM32, "EPSG:4326", always_xy=True).transform(x, y)

    model = terrain_model.build_terrain_model(
        _NoFarDatasets(["far.tif"]), "near.tif", Point(lng, lat), 5.0, 30.0, 15.0,
        processed_dir=tmp_path,
    )

    def far_at(east):
        row = int((model.far.y0 - y) / model.far.cell)
        return model.far.data[row, int((x + east - model.far.x0) / model.far.cell)]

    assert model.terrain.cell == 10.0
    assert model.far.cell == 50.0
    assert far_at(3000.0) == pytest.approx(500.0)  # only the far dataset reaches here
    assert far_at(0.0) == pytest.approx(500.0)  # far first, detail fills the rest
    with pytest.raises(ValueError):
        terrain_model.build_terrain_model(
            _NoFarDatasets(), "../near.tif", Point(lng, lat), 5.0, 30.0, 15.0,
            processed_dir=tmp_path,
        )


@pytest.mark.parametrize(
    "transform",
    [Affine(10, 1, 0, 0, -10, 0), Affine(10, 0, 0, 0, -12, 0), Affine(10, 0, 0, 0, 10, 0)],
)
def test_import_rejects_grids_the_kernels_cannot_read(transform):
    with pytest.raises(ValueError):
        _check_grid(transform)


def test_sample_grid_points_inside_polygon():
    polygon = Polygon([(0, 0), (100, 0), (100, 100), (0, 100)])
    points = area_search.sample_grid_points(polygon, 25.0)
    # Only strictly interior positions (25/50/75 on both axes) are kept.
    assert len(points) == 9
    assert all(polygon.contains(Point(p)) for p in points)


def _wide_flat_model():
    """100 x 100 km of flat ground in 100 m cells, so that 50 km of dots fit."""
    cells = 1100
    grid = terrain_model.Grid(
        data=np.zeros((cells, cells), dtype=np.float32),
        x0=terrain.OBSERVER_X - 55_000.0, y0=terrain.OBSERVER_Y + 55_000.0, cell=100.0,
    )
    return terrain_model.TerrainModel(
        terrain=grid, surface=grid, building_mask=np.zeros(grid.data.shape, dtype=bool),
        far=grid, crs=UTM32, warnings=[],
    )


@pytest.mark.parametrize("fov", [40.0, 360.0])
def test_the_number_of_dots_is_limited(fov):
    lng, lat = to_wgs84(UTM32, terrain.OBSERVER_X, terrain.OBSERVER_Y)
    params = {**PARAMS, "fov": fov, "radius_km": 50.0, "display_spacing_m": 10.0,
              "include_dots": True}

    result = point_view(_wide_flat_model(), lng, lat, params)

    spacing = result["meta"]["display_spacing_m"]
    assert 0 < result["meta"]["count"] <= settings.MAX_DOTS
    assert spacing > 10.0
    (warning,) = [w for w in result["meta"]["warnings"] if w["code"] == "SPACING_WIDENED"]
    assert warning["params"] == {"spacing_m": spacing}
    assert f"{spacing:g} m apart" in warning["message"]


def test_a_spacing_within_the_limit_is_kept():
    lng, lat = to_wgs84(UTM32, terrain.OBSERVER_X, terrain.OBSERVER_Y)

    params = {**PARAMS, "include_dots": True, "display_spacing_m": 50.0}
    result = point_view(make_model(terrain.flat()), lng, lat, params)

    assert result["meta"]["display_spacing_m"] == 50.0
    assert result["meta"]["warnings"] == []


def test_horizon_warning_says_how_far_and_where():
    from app.engine.scoring import horizon_warnings

    point, = horizon_warnings(9.0, 100.0, azimuth=270.0)
    assert point["params"] == {"min_checked_km": 9.0, "azimuth": 270.0}
    area, = horizon_warnings(9.0, 100.0)
    assert area["params"] == {"min_checked_km": 9.0}
    assert horizon_warnings(100.0, 100.0) == []
