"""The reference calculation must itself give known answers."""

from __future__ import annotations

import math

import pytest

from tests import terrain
from tests.reference import highest_angle

EYE = 1.8
MAX_M = 1900.0


def _angle(surface, azimuth: float) -> float:
    return highest_angle(
        surface, terrain.CELL, terrain.CENTRE, terrain.CENTRE, EYE, azimuth, MAX_M
    )


def test_flat():
    _, surface = terrain.flat()
    # The farthest point is the highest one, slightly below eye level.
    expected = math.degrees(math.atan(-EYE / MAX_M - MAX_M / terrain.EFFECTIVE_DIAMETER_M))
    assert _angle(surface, 37.0) == pytest.approx(expected, abs=1e-4)


def test_wall():
    _, surface = terrain.wall(distance_m=200.0, height_m=20.0, azimuth=0.0)
    expected = math.degrees(math.atan((20.0 - EYE) / 200.0))
    assert _angle(surface, 0.0) == pytest.approx(expected, abs=0.01)
    assert _angle(surface, 180.0) < 0.0


def test_ridge():
    _, surface = terrain.ridge(azimuth=90.0, angle_deg=5.0)
    assert _angle(surface, 90.0) == pytest.approx(5.0, abs=0.01)
    assert _angle(surface, 270.0) < 0.0
