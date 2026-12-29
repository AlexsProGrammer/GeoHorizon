"""Places you keep, on the server (audit 2 plan 10, part A).

The ``db`` tests empty the table of ``TEST_DATABASE_URL``.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from app.api import favourites
from app.main import app
from tests.test_ingestion import db, db_engine  # noqa: F401

POINT_VIEW = "m=point&goal=sky&az=270&p=47.96000%2C12.57000"
AREA_VIEW = "m=area&a=47.96000%2C12.56000%3B47.96000%2C12.58000%3B47.98000%2C12.57000"


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def stored(client, db, monkeypatch):  # noqa: F811
    monkeypatch.setattr(favourites, "SessionLocal", sessionmaker(bind=db))
    return client


@pytest.mark.parametrize("body", [
    {"name": "", "view": POINT_VIEW},
    {"name": "   ", "view": POINT_VIEW},
    {"name": "x" * 61, "view": POINT_VIEW},
    {"name": "a\u0000b", "view": POINT_VIEW},
    {"name": "Home", "view": "m=other&p=47,12"},
    {"name": "Home", "view": "javascript:alert(1)"},
    {"name": "Home", "view": "m=point&p=<script>"},
    {"name": "Home", "view": "m=point&x=" + "1" * 20_000},
    {"name": "Home", "view": POINT_VIEW, "note": "x" * 2001},
    {"name": "Home", "view": POINT_VIEW, "seen": "perhaps"},
    {"name": "Home", "view": POINT_VIEW, "visited_on": "yesterday"},
    {"name": "Home", "view": POINT_VIEW, "geom": "POINT(0 0)"},
])
def test_bad_favourites_are_refused(client, body):
    assert client.post("/favourites", json=body).status_code == 422


@pytest.mark.parametrize("view, position", [
    (POINT_VIEW, (12.57, 47.96)),
    (AREA_VIEW, (12.57, 47.96667)),
    ("m=point&goal=sky", None),
    ("m=point&p=95%2C12", None),
    ("m=sight&tp=47.90000%2C12.50000", (12.50, 47.90)),
])
def test_the_position_comes_from_the_view(view, position):
    found = favourites.position_of(view)

    assert found is None if position is None else found == pytest.approx(position, abs=1e-4)


@pytest.mark.db
def test_add_list_change_delete(stored):
    added = stored.post("/favourites", json={"name": " Home ", "view": POINT_VIEW})
    assert added.status_code == 201
    home = added.json()
    assert home["name"] == "Home"
    assert (home["lng"], home["lat"]) == pytest.approx((12.57, 47.96))
    assert home["note"] is None and home["visited_on"] is None

    changed = stored.patch(f"/favourites/{home['id']}", json={
        "note": "by the chapel", "visited_on": "2026-12-20", "seen": "partly",
    }).json()
    assert (changed["note"], changed["visited_on"], changed["seen"]) == (
        "by the chapel", "2026-12-20", "partly")
    assert stored.get("/favourites").json()["favourites"] == [changed]

    assert stored.delete(f"/favourites/{home['id']}").status_code == 200
    assert stored.get("/favourites").json()["favourites"] == []
    assert stored.delete(f"/favourites/{home['id']}").status_code == 404
    assert stored.patch(f"/favourites/{home['id']}", json={"note": "x"}).status_code == 404


@pytest.mark.db
def test_copying_twice_creates_no_duplicates(stored):
    body = {"name": "Home", "view": POINT_VIEW}

    first = stored.post("/favourites", json=body)
    second = stored.post("/favourites", json=body)

    assert (first.status_code, second.status_code) == (201, 200)
    assert first.json()["id"] == second.json()["id"]
    # The same name for another view is another place, not an overwrite.
    stored.post("/favourites", json={"name": "Home", "view": AREA_VIEW})
    assert len(stored.get("/favourites").json()["favourites"]) == 2


@pytest.mark.db
def test_moving_a_favourite_forgets_the_visit(stored):
    home = stored.post("/favourites", json={
        "name": "Home", "view": POINT_VIEW, "note": "n", "seen": "open",
        "visited_on": "2026-12-20",
    }).json()

    turned = stored.patch(f"/favourites/{home['id']}",
                          json={"view": POINT_VIEW.replace("az=270", "az=90")}).json()
    moved = stored.patch(f"/favourites/{home['id']}",
                         json={"view": POINT_VIEW.replace("12.57", "12.59")}).json()

    assert turned["seen"] == "open"
    assert moved["seen"] is None and moved["visited_on"] is None and moved["note"] == "n"


@pytest.mark.db
def test_the_list_is_limited(stored, monkeypatch):
    monkeypatch.setattr(favourites, "MAX_FAVOURITES", 1)
    stored.post("/favourites", json={"name": "a", "view": POINT_VIEW})

    assert stored.post("/favourites", json={"name": "b", "view": POINT_VIEW}).status_code == 409
    assert stored.post("/favourites", json={"name": "a", "view": POINT_VIEW}).status_code == 200
