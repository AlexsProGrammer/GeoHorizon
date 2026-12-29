"""From where can I see this? (audit 2 plan 10, part D)."""

from __future__ import annotations

import numpy as np
import pytest

from app.engine import sight
from app.engine.geo import OutsideDatasetError
from app.engine.horizon import BLOCKED, CLEAR, GRAZING, UNKNOWN, profile_states, to_wgs84
from tests import terrain
from tests.test_api_jobs import AREA, client, data, redis_server  # noqa: F401
from tests.test_scenarios import UTM32, make_model

X, Y = terrain.OBSERVER_X, terrain.OBSERVER_Y
EYE = 1.8


def look(model, points, target, height=0.0, **kwargs):
    return sight.sight_search(
        model, points, target, observer_height=EYE, target_height=height, **kwargs
    )


@pytest.mark.parametrize("azimuth", [0, 90, 180, 270])
def test_agrees_with_a_point_view_from_the_same_position(azimuth):
    model = make_model(terrain.random_hills(seed=4))
    distances = np.arange(100.0, 1900.0, 100.0)
    dx, dy = np.sin(np.radians(azimuth)), np.cos(np.radians(azimuth))
    seen = set()
    for distance in distances:
        target = (X + dx * distance, Y + dy * distance)
        states = profile_states(model, X, Y, EYE, np.array([float(azimuth)]), distance, distance)
        result = look(model, [(X, Y)], target)
        expected = {CLEAR: sight.VISIBLE, GRAZING: sight.BARELY, BLOCKED: sight.HIDDEN,
                    UNKNOWN: sight.UNKNOWN}[states[0, 0]]
        assert result.state[0] == expected, distance
        seen.add(expected)
    assert seen


def test_a_target_behind_a_wall():
    model = make_model(terrain.wall(300.0, 20.0, 0.0))

    hidden = look(model, [(X, Y)], (X, Y + 600))
    in_front = look(model, [(X, Y)], (X, Y + 200))
    tall = look(model, [(X, Y)], (X, Y + 600), height=60.0)

    assert hidden.state[0] == sight.HIDDEN
    # The line passes 20 m of wall at half the distance.
    assert hidden.missed_m[0] == pytest.approx((20 - EYE) / 300 * 600 + EYE, abs=1.5)
    assert in_front.state[0] == sight.VISIBLE and in_front.missed_m[0] == 0.0
    assert tall.state[0] == sight.VISIBLE


def test_missing_data_and_a_target_at_the_edge():
    ground, surface = terrain.flat()
    east, north = terrain.offsets()
    gap = (north > 500) & (north < 600)
    ground[gap] = np.nan
    surface[gap] = np.nan
    model = make_model((ground, surface))
    edge = (X + 1999.0, Y)

    result = look(model, [(X, Y), (X, Y + 550), (X + 5000, Y)], (X, Y + 1000))

    assert list(result.state) == [sight.UNKNOWN] * 3
    assert np.all(np.isnan(result.missed_m))
    assert look(model, [(X, Y)], edge).state[0] == sight.VISIBLE
    with pytest.raises(OutsideDatasetError):
        look(model, [(X, Y)], (X + 5000, Y))


def test_a_summit_does_not_hide_itself():
    east, north = terrain.offsets()
    ground = (50.0 * np.exp(-((east**2 + (north - 800) ** 2) / (2 * 30.0**2)))).astype(np.float32)
    model = make_model((ground, ground.copy()))
    beside = (X, Y + 830)  # behind the top, as a point in OSM can be

    assert look(model, [(X, Y)], beside).state[0] != sight.VISIBLE
    assert look(model, [(X, Y)], beside, summit=True).state[0] == sight.VISIBLE


def test_progress_and_cancelling():
    model = make_model(terrain.flat())
    points = [(X + i, Y) for i in range(600)]
    seen = []

    look(model, points, (X, Y + 500), threads=2, on_progress=lambda d, t: seen.append((d, t)))

    assert seen[-1] == (600, 600)
    with pytest.raises(sight.SearchCancelled):
        look(model, points, (X, Y + 500), threads=2, is_cancelled=lambda: True)


# --- the API -------------------------------------------------------------------

LNG, LAT = to_wgs84(UTM32, X, Y + 800)
SIGHT = {
    **{key: AREA[key] for key in ("dataset", "search_area", "grid_step_m")},
    "target": {"lng": float(LNG), "lat": float(LAT)},
}


def test_a_sight_search_gives_one_state_per_position(client):  # noqa: F811
    job = client.post("/viewshed/sight", json=SIGHT).json()["task_id"]

    assert client.get(f"/viewshed/status/{job}").json()["state"] == "SUCCESS"
    result = client.get(f"/viewshed/result/{job}").json()
    assert result["type"] == "Sight"
    count = result["meta"]["count"]
    assert count > 0
    assert len(result["cells"]) == len(result["states"]) == len(result["missed_m"]) == count
    assert set(result["states"]) == {sight.VISIBLE}  # flat ground
    assert result["target"]["ground_m"] == 100.0
    grid = result["meta"]["grid"]
    assert max(result["cells"]) < grid["cols"] * grid["rows"]


@pytest.mark.parametrize("change", [
    {"target": {"lng": 0.0, "lat": 0.0}},  # no elevation data
    {"target": {"lng": 12.0, "lat": 95.0}},
    {"target_height": -1},
    {"azimuth": 90},
])
def test_impossible_sight_searches_are_refused(client, change):  # noqa: F811
    assert client.post("/viewshed/sight", json={**SIGHT, **change}).status_code == 422


def test_a_point_result_names_peaks_and_the_path_distance(client, monkeypatch):  # noqa: F811
    from app.worker import viewshed_tasks
    from tests.test_api_jobs import POINT

    top_lng, top_lat = to_wgs84(UTM32, X, Y + 1000)
    monkeypatch.setattr(viewshed_tasks, "load_peaks", lambda *_: (
        [{"name": "Top", "ele": 512.0, "lng": float(top_lng), "lat": float(top_lat)}], True,
    ))

    job = client.post("/viewshed/point", json=POINT).json()["task_id"]
    result = client.get(f"/viewshed/result/{job}").json()

    assert [p["name"] for p in result["peaks"]] == ["Top"]
    assert result["peaks"][0]["visible"] is True
    assert result["meta"]["peaks_limited"] is True
    assert result["path_distance_m"] is None
