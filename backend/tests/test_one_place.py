"""One place: all directions, visible ground as an image (audit 2 plan 08)."""

from __future__ import annotations

import io
import json
import math

import numpy as np
import pytest
from PIL import Image

from app.engine import ground_image as ground
from app.engine.horizon import CLEAR, GRAZING, UNKNOWN, profile_states, to_wgs84
from app.engine.sightlines import point_view
from tests import terrain
from tests.test_api_jobs import POINT, client, data, redis_server  # noqa: F401
from tests.test_engine import PARAMS, _wide_flat_model
from tests.test_scenarios import UTM32, make_model

X, Y = terrain.OBSERVER_X, terrain.OBSERVER_Y
LNG, LAT = to_wgs84(UTM32, X, Y)
EYE = 1.8


def classes_of(model, radius_m=1000.0):
    png, meta = ground.ground_layer(model, X, Y, EYE, radius_m)
    image = Image.open(io.BytesIO(png))
    assert image.mode == "P"
    return np.array(image), meta


def pixel(classes, meta, east, north):
    mpp = meta["metres_per_pixel"]
    half = classes.shape[0] * mpp / 2
    return classes[int((half - north) // mpp), int((east + half) // mpp)]


def test_a_wall_hides_the_ground_behind_it():
    model = make_model(terrain.wall(300.0, 20.0, 270.0))

    classes, meta = classes_of(model)

    assert pixel(classes, meta, -150, 0) == ground.VISIBLE
    assert pixel(classes, meta, -305, 0) == ground.TREETOP
    assert pixel(classes, meta, -600, 0) == ground.HIDDEN
    assert pixel(classes, meta, 600, 0) == ground.VISIBLE
    assert classes[0, 0] == ground.OUTSIDE  # the corners are beyond the radius
    assert classes.shape == (400, 400)  # 2 km in 5 m cells
    west, north = meta["corners"][0]
    east, south = meta["corners"][2]
    assert west < LNG < east and south < LAT < north


def test_treetops_only_where_an_obstacle_stands():
    model = make_model(terrain.wall(300.0, 20.0, 270.0))

    classes, meta = classes_of(model)

    rows, cols = np.nonzero(classes == ground.TREETOP)
    half = classes.shape[0] * meta["metres_per_pixel"] / 2
    east = (cols + 0.5) * meta["metres_per_pixel"] - half
    assert len(rows)
    assert np.all((east < -295) & (east > -315))


def test_pixels_agree_with_the_states():
    model = make_model(terrain.random_hills(seed=4))
    classes, meta = classes_of(model)
    size, mpp = classes.shape[0], meta["metres_per_pixel"]
    states = profile_states(model, X, Y, EYE, np.arange(720) * 0.5, 1000.0, mpp)
    expected = {CLEAR: ground.VISIBLE, GRAZING: ground.BARELY, UNKNOWN: ground.NO_DATA}
    rng = np.random.default_rng(8)

    seen = set()
    for row, col in rng.integers(0, size, size=(1000, 2)):
        east = (col + 0.5) * mpp - size * mpp / 2
        north = size * mpp / 2 - (row + 0.5) * mpp
        distance = math.hypot(east, north)
        if distance > 1000.0:
            assert classes[row, col] == ground.OUTSIDE
            continue
        # On the central meridian, so grid north is true north.
        ray = round(math.degrees(math.atan2(east, north)) / 0.5) % 720
        k = min(states.shape[1] - 1, max(0, round(distance / mpp) - 1))
        assert classes[row, col] == expected.get(states[ray, k], ground.HIDDEN)
        seen.add(int(classes[row, col]))
    assert {ground.VISIBLE, ground.HIDDEN} <= seen


def test_views_near_the_data_edge_show_no_data():
    model = make_model(terrain.flat())  # 2 km to every side

    classes, meta = classes_of(model, radius_m=3000.0)

    assert pixel(classes, meta, -1000, 0) == ground.VISIBLE
    assert pixel(classes, meta, -2500, 0) == ground.NO_DATA


def test_large_radii_use_finer_rays_and_a_small_image():
    assert ground.ray_step(19_000.0) == 0.5
    assert ground.ray_step(20_000.0) == 0.25
    classes, meta = classes_of(_wide_flat_model(), radius_m=50_000.0)
    assert classes.shape == (1000, 1000)  # 100 km in 100 m cells
    assert meta["metres_per_pixel"] == 100.0


def view(model, **changes):
    return point_view(model, LNG, LAT, {**PARAMS, **changes})


def test_a_point_result_covers_all_directions():
    model = make_model(terrain.wall(300.0, 20.0, 270.0))

    result = view(model)

    assert [entry["azimuth"] for entry in result["horizon"]] == [i * 0.5 for i in range(720)]
    west = result["horizon"][540]
    assert west["kind"] == 2  # vegetation: something stands on the ground
    assert west["farthest_km"] == pytest.approx(0.31, abs=0.02)
    assert result["horizon"][180]["kind"] == 1
    assert result["horizon"][180]["visible_km2"] > west["visible_km2"] > 0
    assert result["samples"]["features"] == []
    assert result["meta"]["count"] == 0


def test_the_summary_is_of_the_asked_direction():
    model = make_model(terrain.wall(300.0, 20.0, 270.0))

    west, east = view(model)["summary"], view(model, azimuth=90.0)["summary"]

    assert (west["score"], west["score_min"], west["score_max"]) == (0.0, 0.0, 0.0)
    assert east["score"] == 1.0
    assert 250 <= west["worst_azimuth"] <= 290
    # 40° of a 1 km circle, all of it visible: 0.349 km².
    assert east["visible_km2"] == pytest.approx(math.pi * 40 / 360, rel=0.02)
    cone = view(model)["horizon"][500:581]  # 250° to 290°
    total = sum(entry["visible_km2"] for entry in cone) / len(cone) * 80
    assert west["visible_km2"] == pytest.approx(total, abs=0.001)


def test_include_dots_gives_the_dots_of_the_asked_view():
    result = view(make_model(terrain.flat()), include_dots=True, display_spacing_m=50.0)

    azimuths = {f["properties"]["azimuth"] for f in result["samples"]["features"]}
    assert result["meta"]["count"] > 0
    assert min(azimuths) >= 250 and max(azimuths) <= 290


def test_relief_is_the_height_above_the_surroundings():
    assert view(make_model(terrain.flat()))["relief_m"] == 0.0
    assert view(make_model(terrain.hilltop(100.0)))["relief_m"] > 50.0


def test_the_result_stays_small_at_the_largest_radius():
    model = _wide_flat_model()
    result = view(model, radius_km=50.0)
    png, _ = ground.ground_layer(model, X, Y, EYE, 50_000.0)

    assert len(json.dumps(result)) + len(png) < 2_000_000


def test_the_image_of_a_point_result_is_served(client):  # noqa: F811
    task_id = client.post("/viewshed/point", json=POINT).json()["task_id"]
    result = client.get(f"/viewshed/result/{task_id}").json()

    response = client.get(f"/viewshed/result/{task_id}/layers/ground")

    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert response.content.startswith(b"\x89PNG")
    meta = result["meta"]["ground"]
    assert len(meta["corners"]) == 4 and meta["metres_per_pixel"] > 0
    assert client.get(f"/viewshed/result/{task_id}/layers/angle").status_code == 404
