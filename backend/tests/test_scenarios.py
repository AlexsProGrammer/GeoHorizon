"""Scenarios with known answers for the horizon engine (audit plan 03).

Beyond the function names in plan 03, these tests assume:

* ``horizon_for_observer`` takes true azimuths and returns a result with the
  arrays ``angle_deg`` and ``checked_m``.
* ``score_azimuths(angle_deg, checked_m, target_altitude_deg, horizon_m)`` is in
  ``app.engine.scoring`` and returns a mapping with ``score`` (``None`` when
  unknown), ``known_fraction`` and ``status`` (one string per azimuth).
"""

from __future__ import annotations

import math

import numpy as np
import pytest

pytest.importorskip("app.engine.horizon")

from pyproj import CRS  # noqa: E402

from app.engine.horizon import (  # noqa: E402
    BLOCKED,
    CLEAR,
    GRAZING,
    horizon_for_observer,
    profile_states,
    to_grid_azimuth,
    view_azimuths,
)
from app.engine.scoring import score_azimuths  # noqa: E402
from app.engine.terrain_model import Grid, TerrainModel  # noqa: E402
from tests import terrain  # noqa: E402
from tests.reference import highest_angle  # noqa: E402

UTM32 = CRS.from_epsg(25832)
EYE = 1.8
# Just inside the synthetic grid, so that flat ground counts as fully checked.
HORIZON_M = 1900.0
TARGET_DEG = 2.0


def make_model(arrays) -> TerrainModel:
    ground, surface = arrays

    def grid(data):
        return Grid(data=data, x0=terrain.X0, y0=terrain.Y0, cell=terrain.CELL)

    # There is no data beyond the near grid.
    far = Grid(data=np.full((2, 2), np.nan, np.float32), x0=terrain.X0, y0=terrain.Y0, cell=50.0)
    return TerrainModel(
        terrain=grid(ground),
        surface=grid(surface),
        building_mask=np.zeros(ground.shape, dtype=bool),
        far=far,
        crs=UTM32,
        warnings=[],
    )


def horizon(model, azimuths, *, horizon_m=HORIZON_M, north_m=0.0):
    return horizon_for_observer(
        model,
        terrain.OBSERVER_X,
        terrain.OBSERVER_Y + north_m,
        EYE,
        np.asarray(azimuths, dtype=float),
        horizon_m,
        horizon_m,
    )


def score(model, azimuth, fov, *, target=TARGET_DEG, horizon_m=HORIZON_M):
    result = horizon(model, view_azimuths(azimuth, fov), horizon_m=horizon_m)
    return score_azimuths(result.angle_deg, result.checked_m, target, horizon_m)


def dots(model, azimuth, fov, *, radius_m=1500.0, spacing_m=50.0):
    return profile_states(
        model,
        terrain.OBSERVER_X,
        terrain.OBSERVER_Y,
        EYE,
        view_azimuths(azimuth, fov),
        radius_m,
        spacing_m,
    )


def test_flat_plain_is_open():
    model = make_model(terrain.flat())

    assert score(model, 0.0, 360.0)["score"] == 1.0
    angles = horizon(model, view_azimuths(0.0, 360.0)).angle_deg
    assert -0.1 < angles.max() < 0.0


def test_hilltop_is_open():
    model = make_model(terrain.hilltop(80.0))

    assert score(model, 0.0, 360.0)["score"] == 1.0


def test_middle_of_a_forest_is_closed():
    model = make_model(terrain.forest(500.0))

    assert score(model, 0.0, 360.0)["score"] == 0.0
    assert np.mean(dots(model, 0.0, 360.0) == BLOCKED) >= 0.95


def test_west_edge_of_a_forest_is_open_to_the_west_only():
    model = make_model(terrain.forest_edge(open_side="west"))

    assert score(model, 270.0, 40.0)["score"] == 1.0
    assert score(model, 90.0, 40.0)["score"] == 0.0


def test_single_tree_blocks_only_a_narrow_strip():
    model = make_model(terrain.single_tree(distance_m=500.0, height_m=30.0, azimuth=0.0))
    step = 0.05
    azimuths = np.arange(-10.0, 10.0, step) % 360.0

    # "Blocked" here means anything that rises above eye level.
    blocked_deg = np.count_nonzero(horizon(model, azimuths).angle_deg > 0.0) * step

    assert 0.5 <= blocked_deg <= 1.5


def test_wall_hides_the_ground_behind_it():
    model = make_model(terrain.wall(distance_m=200.0, height_m=20.0, azimuth=0.0))

    north = dots(model, 0.0, 60.0)
    distances = 50.0 * np.arange(1, north.shape[1] + 1)

    assert np.all(north[:, distances > 250.0] == BLOCKED)
    assert np.all(dots(model, 180.0, 60.0) == CLEAR)


def test_near_wall_is_found_with_coarse_dot_spacing():
    model = make_model(terrain.wall(distance_m=60.0, height_m=20.0, azimuth=0.0))

    states = dots(model, 0.0, 40.0, spacing_m=500.0)

    assert states.shape[1] == 3
    assert np.all(states == BLOCKED)


def test_uphill_slope_is_clear_and_never_grazing():
    model = make_model(terrain.slope_up(azimuth=0.0, gradient=0.1))

    states = dots(model, 0.0, 40.0)

    assert not np.any(states == GRAZING)
    assert np.all(states == CLEAR)


@pytest.mark.parametrize("target,expected", [(3.0, 0.0), (10.0, 1.0)])
def test_ridge_depends_on_the_target_altitude(target, expected):
    model = make_model(terrain.ridge(azimuth=0.0, angle_deg=5.0))

    assert score(model, 0.0, 20.0, target=target)["score"] == expected


def test_observer_stands_on_the_ground_inside_a_forest():
    model = make_model(terrain.forest(500.0))

    angle = horizon(model, [0.0]).angle_deg[0]

    # The first sample is one cell away. On top of the canopy this would be ~0.
    assert angle == pytest.approx(math.degrees(math.atan((30.0 - EYE) / terrain.CELL)), abs=0.5)


def test_missing_terrain_is_unknown_not_open():
    model = make_model(terrain.flat())

    result = score(model, 0.0, 360.0, horizon_m=100_000.0)

    assert set(result["status"]) == {"unknown"}
    assert result["known_fraction"] == 0.0
    assert result["score"] is None


def test_blocked_stays_blocked_when_the_data_ends_behind_it():
    model = make_model(terrain.ridge(azimuth=0.0, angle_deg=5.0))

    result = score(model, 0.0, 20.0, horizon_m=100_000.0)

    assert set(result["status"]) == {"blocked"}
    assert result["score"] == 0.0


def test_each_position_gets_its_own_horizon():
    model = make_model(terrain.wall(distance_m=200.0, height_m=20.0, azimuth=0.0))

    before = horizon(model, [0.0]).angle_deg[0]
    behind = horizon(model, [0.0], north_m=300.0).angle_deg[0]
    again = horizon(model, [0.0]).angle_deg[0]

    assert before > 4.0
    assert behind < 0.0
    assert again == before


def test_true_azimuth_is_converted_to_grid_azimuth():
    grid = to_grid_azimuth(np.array([270.0]), UTM32, 12.65061, 47.84367)

    assert grid[0] == pytest.approx(267.29, abs=0.05)


def test_engine_agrees_with_the_reference():
    arrays = terrain.random_hills(seed=1)
    model = make_model(arrays)
    azimuths = np.arange(20) * 18.0 + 3.0
    eye = float(arrays[0][terrain.CENTRE, terrain.CENTRE]) + EYE

    expected = [
        highest_angle(
            arrays[1], terrain.CELL, terrain.CENTRE, terrain.CENTRE, eye, az, HORIZON_M
        )
        for az in azimuths
    ]

    np.testing.assert_allclose(horizon(model, azimuths).angle_deg, expected, atol=0.1)
