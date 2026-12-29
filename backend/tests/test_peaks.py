"""Names of visible peaks (audit 2 plan 10, part C)."""

from __future__ import annotations

import numpy as np
import pytest
from shapely.geometry import MultiPolygon, box
from sqlalchemy.orm import Session

from app.engine.horizon import to_wgs84
from app.engine.peaks import find_peaks, load_peaks
from app.models.gis import Place, upsert_dataset
from tests import terrain
from tests.test_ingestion import db, db_engine  # noqa: F401
from tests.test_scenarios import UTM32, make_model

X, Y = terrain.OBSERVER_X, terrain.OBSERVER_Y
EYE = 1.8


def peak(name, north_m, ele=None, east_m=0.0):
    lng, lat = to_wgs84(UTM32, X + east_m, Y + north_m)
    return {"name": name, "ele": ele, "lng": float(lng), "lat": float(lat)}


def landscape():
    """A 60 m ridge 1 km to the north, a hill in front of it and one behind."""
    east, north = terrain.offsets()
    ground = np.zeros((terrain.SIZE, terrain.SIZE), dtype=np.float32)
    ground[(north >= 1000) & (north < 1020)] = 60.0
    for distance, height in ((500, 20.0), (1500, 30.0)):
        ground[(np.abs(east) <= 10) & (np.abs(north - distance) <= 10)] = height
    return make_model((ground, ground.copy()))


def found(model, peaks, horizon_m=1900.0, **kwargs):
    result = find_peaks(model, X, Y, EYE, peaks, horizon_m, **kwargs)
    return {entry["name"]: entry for entry in result}


def test_in_front_of_on_and_behind_a_ridge():
    peaks = [peak("front", 500), peak("on", 1010), peak("behind", 1500)]

    result = found(landscape(), peaks)

    # Lower than the ridge behind it, and still in plain view.
    assert result["front"]["visible"] is True
    assert result["on"]["visible"] is True
    assert result["behind"]["visible"] is False
    assert result["on"]["azimuth"] == 0.0
    assert result["on"]["distance_km"] == 1.01
    assert result["on"]["height_m"] == 60  # from the terrain, without an OSM height


def test_the_height_in_osm_is_named_but_the_terrain_decides():
    result = found(landscape(), [peak("behind", 1500, ele=900)])

    assert result["behind"]["height_m"] == 900
    assert result["behind"]["visible"] is False


def test_the_summit_may_be_a_little_beside_the_point():
    result = found(landscape(), [peak("front", 500, east_m=60)])

    assert result["front"]["visible"] is True
    assert result["front"]["height_m"] == 20


def test_beyond_the_checked_distance_is_unknown():
    # The data ends after 2 km. The high one could be seen over the ridge.
    peaks = [peak("high", 5000, ele=900), peak("low", 5000, ele=10, east_m=1)]

    result = found(landscape(), peaks, horizon_m=10_000.0)

    assert result["high"]["visible"] is None
    assert result["low"]["visible"] is False  # the ridge hides it anyway


def test_peaks_beyond_the_check_distance_or_underfoot_are_left_out():
    peaks = [peak("far", 5000, ele=900), peak("here", 20)]

    assert found(landscape(), peaks, horizon_m=1900.0) == {}


def test_at_most_so_many_visible_ones_first():
    peaks = [peak("behind", 1500), peak("front", 500), peak("on", 1010)]

    result = find_peaks(landscape(), X, Y, EYE, peaks, 1900.0, limit=2)

    assert sorted(entry["name"] for entry in result) == ["front", "on"]


# --- reading peaks -------------------------------------------------------------


@pytest.mark.db
def test_peaks_are_read_once_and_missing_coverage_is_noted(db):  # noqa: F811
    with Session(db) as session:
        for source in ("a.pbf", "b.pbf"):  # overlapping files hold the same peak
            session.add(Place(
                name="Top", kind="peak", ele=900.0, source_file=source, osm_type="node",
                osm_id=1, geom="SRID=4326;POINT(12.5 47.8)",
            ))
        session.add(Place(name="Town", kind="town", osm_type="node", osm_id=2,
                          geom="SRID=4326;POINT(12.5 47.8)"))
        upsert_dataset(session.connection(), filename="a.pbf", kind="obstacles",
                       coverage=MultiPolygon([box(12.0, 47.5, 13.0, 48.1)]))
        session.commit()

        peaks, limited = load_peaks(session, 12.5, 47.8, 20_000.0)
        _, wider = load_peaks(session, 12.5, 47.8, 100_000.0)

    assert peaks == [{"name": "Top", "ele": 900.0, "lng": 12.5, "lat": 47.8}]
    assert not limited and wider
