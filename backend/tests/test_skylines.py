"""Stored 360° skylines (audit 2 plan 06)."""

from __future__ import annotations

import json
import math
import os
from pathlib import Path

import numpy as np
import pytest

from app.core import jobs, results, settings
from app.engine import area_search, skyline, skyline_cache
from app.engine.area_search import score_points, trace_skylines
from app.engine.horizon import horizon_for_observer, view_azimuths
from app.engine.scoring import score_azimuths
from app.engine.terrain_model import Grid, TerrainModel
from app.api import viewshed
from app.worker import viewshed_tasks
from tests import terrain
from tests.test_api_jobs import AREA, client, data, redis_server, square  # noqa: F401
from tests.test_scenarios import UTM32, make_model

X, Y = terrain.OBSERVER_X, terrain.OBSERVER_Y
HORIZON_M = 1500.0


def _trace(model, points=((X, Y),), *, horizon_m=HORIZON_M, view_m=1000.0):
    return trace_skylines(
        model, list(points), horizon_m=horizon_m, view_m=view_m, observer_height=1.8
    )


# --- the score rule (M3) -----------------------------------------------------


@pytest.mark.parametrize("blocked, open_, unknown, score, low, high", [
    (6, 0, 4, None, 0.0, 0.4),
    (9, 0, 1, 0.0, 0.0, 0.1),
    (0, 8, 2, 1.0, 0.8, 1.0),
    (0, 0, 10, None, 0.0, 1.0),
])
def test_a_score_is_only_given_when_the_unknown_part_cannot_change_its_colour(
    blocked, open_, unknown, score, low, high,
):
    angle = np.array([10.0] * blocked + [0.0] * open_ + [0.0] * unknown)
    checked = np.array([20_000.0] * (blocked + open_) + [100.0] * unknown)

    scored = score_azimuths(angle, checked, 2.0, 100_000.0)

    assert (scored["score"], scored["score_min"], scored["score_max"]) == (score, low, high)


# --- the stored format --------------------------------------------------------


def test_angles_are_kept_to_a_hundredth_with_both_special_values():
    angle = np.array([-89.996, -0.004, 0.006, 89.996, 12.34, 12.34, np.nan])
    early = np.array([False, False, False, False, False, True, True])

    raw = skyline.encode_angle(angle, early)
    decoded, decoded_early = skyline.decode_angle(raw)

    assert raw.dtype == np.dtype("<i2")
    assert raw[-1] == -32768
    assert raw[-2] == 1234 + 20000
    np.testing.assert_allclose(decoded[:-1], [-90.0, 0.0, 0.01, 90.0, 12.34, 12.34])
    assert math.isnan(decoded[-1])
    np.testing.assert_array_equal(decoded_early, early)


def test_the_layers_have_the_agreed_types():
    layers = _trace(make_model(terrain.random_hills(seed=1)))

    assert {name: (a.dtype.str.lstrip("<|"), a.shape) for name, a in layers.items()} == {
        "angle": ("i2", (1, 180)), "blocker": ("u2", (1, 180)), "kind": ("u1", (1, 180)),
        "checked": ("u2", (1, 180)), "farthest": ("u2", (1, 180)), "visible": ("u2", (1, 180)),
    }


def test_rating_stored_layers_equals_scoring_the_azimuths():
    model = make_model(terrain.random_hills(seed=3))
    layers = _trace(model, horizon_m=100_000.0)  # the data ends early everywhere
    rays = horizon_for_observer(
        model, X, Y, 1.8, np.arange(180) * 2.0, 100_000.0, 1000.0
    )
    rng = np.random.default_rng(5)
    views = [(359.0, 40.0), (0.0, 360.0), (1.0, 5.0)]
    views += [(rng.uniform(0, 360), rng.uniform(5, 360)) for _ in range(50)]

    for azimuth, fov in views:
        target = float(rng.uniform(-1.0, 6.0))
        index = skyline.view_rays(azimuth, fov)
        offset = (index * 2.0 - azimuth + 180.0) % 360.0 - 180.0
        if fov < 360:
            assert np.all(np.abs(offset) <= fov / 2 + 1e-9)
            assert index.size in (math.floor(fov / 2), math.floor(fov / 2) + 1)
        expected = score_azimuths(
            np.round(rays.angle_deg[index], 2), rays.checked_m[index], target, 100_000.0
        )
        rated = skyline.rate(
            {name: a[0] for name, a in layers.items()}, azimuth, fov, target, 100_000.0
        )
        for name in ("score", "score_min", "score_max", "known_fraction"):
            assert rated[name] == expected[name], (name, azimuth, fov, target)


@pytest.mark.parametrize("fov", [20.0, 40.0, 90.0, 360.0])
def test_rays_of_two_degrees_score_almost_like_fine_ones(fov):
    model = make_model(terrain.random_hills(seed=7))
    rng = np.random.default_rng(8)
    points = [(X + e, Y + n) for e, n in rng.uniform(-600.0, 600.0, (60, 2))]
    # Short enough that no ray leaves the grid.
    horizon_m = 1300.0
    layers = _trace(model, points, horizon_m=horizon_m)
    errors = []

    for i, (x, y) in enumerate(points):
        azimuth = float(rng.uniform(0, 360))
        azimuths = view_azimuths(azimuth, fov)
        fine = horizon_for_observer(model, x, y, 1.8, azimuths, horizon_m, 1000.0)
        expected = score_azimuths(fine.angle_deg, fine.checked_m, 2.0, horizon_m)
        rated = skyline.rate(
            {name: a[i] for name, a in layers.items()}, azimuth, fov, 2.0, horizon_m
        )
        assert expected["known_fraction"] == 1.0
        errors.append(abs(rated["score"] - expected["score"]))

    assert np.mean(errors) < 0.01


# --- visible ground -----------------------------------------------------------


def _flat_model(cell: float, half_m: float, surface=None) -> TerrainModel:
    cells = int(2 * half_m / cell) + 1
    ground = np.zeros((cells, cells), dtype=np.float32)
    top = ground if surface is None else surface(ground.copy())

    def grid(values):
        half = cells * cell / 2
        return Grid(data=values, x0=X - half, y0=Y + half, cell=cell)

    far = Grid(data=np.full((2, 2), np.nan, np.float32), x0=X, y0=Y, cell=50.0)
    return TerrainModel(
        terrain=grid(ground), surface=grid(top),
        building_mask=np.zeros(ground.shape, dtype=bool), far=far, crs=UTM32, warnings=[],
    )


def _visible_km2(model, view_m: float) -> float:
    azimuths = np.arange(180) * 2.0
    rays = horizon_for_observer(model, X, Y, 1.8, azimuths, view_m, view_m)
    return float(rays.visible_m.sum()) * math.radians(2.0) / 1e6


def test_the_visible_ground_of_a_flat_plain_ends_at_the_earth_curvature():
    theory = math.pi * 1.8 * terrain.EFFECTIVE_DIAMETER_M / 1e6  # 82.8 km²

    assert _visible_km2(_flat_model(20.0, 6000.0), 10_000.0) == pytest.approx(theory, rel=0.02)


def test_a_wall_all_around_leaves_only_the_inside_visible():
    def wall(surface):
        index = (np.arange(surface.shape[0]) - surface.shape[0] // 2) * 2.0
        distance = np.hypot(*np.meshgrid(index, index))
        surface[(distance >= 200.0) & (distance < 210.0)] = 20.0
        return surface

    visible = _visible_km2(_flat_model(2.0, 600.0, wall), 500.0)

    assert visible == pytest.approx(math.pi * 200.0**2 / 1e6, rel=0.05)


def test_a_position_without_data_sees_no_ground():
    layers = _trace(make_model(terrain.flat()), [(terrain.X0 - 100.0, Y)])

    assert not layers["visible"].any()
    assert np.all(layers["angle"] == -32768)
    assert np.all(layers["kind"] == skyline.NOTHING)


# --- what blocks --------------------------------------------------------------


def _kind_to_the_north(model) -> int:
    return int(_trace(model)["kind"][0, 0])


def test_forest_building_and_ridge_are_told_apart():
    forest = make_model(terrain.wall(distance_m=200.0, height_m=20.0, azimuth=0.0))
    assert _kind_to_the_north(forest) == skyline.VEGETATION

    building = make_model(terrain.wall(distance_m=200.0, height_m=20.0, azimuth=0.0))
    building.building_mask[building.surface.data > 0] = True
    assert _kind_to_the_north(building) == skyline.BUILDING

    ridge = make_model(terrain.ridge(azimuth=0.0, angle_deg=5.0))
    assert _kind_to_the_north(ridge) == skyline.TERRAIN


def test_a_ridge_behind_a_lower_forest_is_terrain():
    ground, _ = terrain.ridge(azimuth=0.0, angle_deg=5.0)
    _, trees = terrain.wall(distance_m=300.0, height_m=10.0, azimuth=0.0)

    model = make_model((ground, np.maximum(ground, trees)))

    assert _kind_to_the_north(model) == skyline.TERRAIN


# --- the area search ----------------------------------------------------------


def _search(client, **extra) -> tuple[str, dict]:
    task_id = client.post("/viewshed/area-search", json={**AREA, **extra}).json()["task_id"]
    assert client.get(f"/viewshed/status/{task_id}").json()["state"] == "SUCCESS"
    return task_id, client.get(f"/viewshed/result/{task_id}").json()


def _layer(client, task_id, name, dtype) -> np.ndarray:
    response = client.get(f"/viewshed/result/{task_id}/layers/{name}")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/octet-stream"
    return np.frombuffer(response.content, dtype).reshape(-1, 180)


@pytest.fixture
def traced(monkeypatch):
    """The 2° traces, one entry per position."""
    calls = []
    real = area_search.trace_into

    def trace(model, x, y, eye, az, *rest):
        if az.size == 180:
            calls.append((x, y))
        real(model, x, y, eye, az, *rest)

    monkeypatch.setattr(area_search, "trace_into", trace)
    # The listed spots are traced again finely, with other numbers of rays.
    return calls


@pytest.fixture
def versions(monkeypatch):
    current = ["v1"]
    monkeypatch.setattr(viewshed, "data_versions", lambda _: list(current))
    monkeypatch.setattr(viewshed_tasks, "data_versions", lambda _: list(current))
    return current


def test_a_result_has_a_grid_and_a_layer_row_per_position(client):
    task_id, result = _search(client, fov=360)
    grid = result["meta"]["grid"]
    cells = [f["properties"]["cell"] for f in result["features"]]

    assert grid["step_m"] == 50 and len(grid["corners"]) == 4
    assert len(set(cells)) == len(cells) and max(cells) < grid["cols"] * grid["rows"]
    north_west, north_east, south_east, south_west = grid["corners"]
    assert north_west[1] > south_west[1] and north_east[0] > north_west[0]
    assert south_east[0] > south_west[0]
    # Row 0 is in the north.
    lats = [f["geometry"]["coordinates"][1] for f in result["features"]]
    assert lats[cells.index(min(cells))] > lats[cells.index(max(cells))]

    assert result["meta"]["layers"]["rays"] == 180
    for name, dtype in result["meta"]["layers"]["types"].items():
        assert len(_layer(client, task_id, name, dtype)) == len(result["features"])
    properties = result["features"][0]["properties"]
    assert properties["score_min"] == properties["score_max"] == 1.0
    assert properties["visible_km2"] > 0


def test_unknown_layers_are_not_found(client):
    task_id, _ = _search(client)

    for name in ("ground", "angle.bin", "%2E%2E"):
        assert client.get(f"/viewshed/result/{task_id}/layers/{name}").status_code == 404


def test_deleting_a_result_removes_its_layers(client):
    task_id, _ = _search(client)
    assert len(list(settings.RESULTS_DIR.iterdir())) == 7

    results.delete_result(task_id)

    assert not list(settings.RESULTS_DIR.iterdir())


def test_an_overlapping_search_only_traces_new_positions(client, traced, versions):
    first_id, first = _search(client, search_area=square(199))
    count = len(traced)
    assert count == first["meta"]["count"] == 49

    traced.clear()
    second_id, second = _search(client, search_area=square(299))

    assert second["meta"]["count"] == 121
    assert len(traced) == 121 - 49
    assert second["meta"]["known_positions"] == 49
    job = jobs.get(second_id)
    assert (job["known_positions"], job["positions"]) == (49, 121)

    def rows(task_id, result):
        angle = _layer(client, task_id, "angle", "<i2")
        return {
            tuple(f["geometry"]["coordinates"]): angle[i].tobytes()
            for i, f in enumerate(result["features"])
        }

    a, b = rows(first_id, first), rows(second_id, second)
    assert all(b[key] == value for key, value in a.items())


def test_another_view_or_grid_step_reuses_the_skylines(client, traced, versions):
    _search(client, search_area=square(199))
    traced.clear()

    _, result = _search(client, search_area=square(199), azimuth=90, grid_step_m=100)

    assert not traced and result["meta"]["known_positions"] == result["meta"]["count"] == 9


@pytest.mark.parametrize("change", [
    {"tree_height": 10}, {"building_height": 10}, {"observer_height": 3},
    {"radius_km": 2}, {"horizon_km": 6}, "import",
])
def test_other_data_or_settings_do_not_reuse_skylines(client, traced, versions, change):
    _search(client)
    count = len(traced)
    traced.clear()
    if change == "import":
        versions[0] = "v2"
        change = {}

    _, result = _search(client, **change)

    assert len(traced) == count and result["meta"]["known_positions"] == 0


def test_a_damaged_tile_is_calculated_again(client, traced, versions):
    _search(client)
    count = len(traced)
    tiles = list((settings.PROCESSED_DIR / "skylines").rglob("*.npz"))
    assert tiles
    for tile in tiles:
        tile.write_bytes(b"not a zip file")
    traced.clear()

    _, result = _search(client, azimuth=90)

    assert len(traced) == count and result["meta"]["known_positions"] == 0
    traced.clear()
    _search(client, azimuth=180)
    assert not traced


def test_nothing_is_cached_when_the_data_changed_meanwhile(client, traced, versions, monkeypatch):
    real = viewshed_tasks.trace_skylines

    def import_meanwhile(*args, **kwargs):
        layers = real(*args, **kwargs)
        versions[0] = "v2"
        return layers

    monkeypatch.setattr(viewshed_tasks, "trace_skylines", import_meanwhile)

    _search(client)

    assert not list((settings.PROCESSED_DIR / "skylines").rglob("*.npz"))


def test_the_longest_unused_tiles_are_deleted_first(tmp_path):
    layers = skyline.empty_layers(1)
    cache = skyline_cache.SkylineCache(tmp_path, "key")
    for i in range(3):
        cache.store(np.array([[i * skyline_cache.TILE_M, 0.0]]), layers)
    files = sorted(tmp_path.rglob("*.npz"))
    for age, path in enumerate(files):
        os.utime(path, (1000 - age, 1000 - age))
    # Reading a tile makes it the most recently used one.
    cache.load(np.array([[2 * skyline_cache.TILE_M, 0.0]]))

    skyline_cache.prune(tmp_path, 2 * files[0].stat().st_size)

    assert [p.exists() for p in files] == [True, False, True]


def test_listed_spots_are_still_calculated_finely(client, monkeypatch):
    steps = []
    real = viewshed_tasks.score_points

    def spy(model, points, params, **kwargs):
        steps.append(kwargs.get("ray_step"))
        return real(model, points, params, **kwargs)

    monkeypatch.setattr(viewshed_tasks, "score_points", spy)

    _search(client)

    assert steps == [0.5]


# --- the browser rates the same way (audit 2 plan 07) -------------------------


EXAMPLES = json.loads((Path(__file__).parent / "skyline_examples.json").read_text())["examples"]


@pytest.mark.parametrize("example", EXAMPLES, ids=[e["name"] for e in EXAMPLES])
def test_the_shared_examples_of_browser_and_backend(example):
    row = {name: np.zeros(180, dtype) for name, dtype in skyline.DTYPES.items()}
    row["angle"] = np.concatenate(
        [np.full(count, value, "<i2") for value, count in example["angle_runs"]]
    )
    row["blocker"][:] = 40
    row["checked"][:] = 2000
    row["farthest"] = np.arange(180).astype("<u2") * 3
    row["visible"] = (np.arange(180) % 7).astype("<u2") * 100

    rated = skyline.rate(
        row, example["azimuth"], example["fov"], example["target"], 100_000.0
    )

    assert {name: rated[name] for name in example["expected"]} == example["expected"]
