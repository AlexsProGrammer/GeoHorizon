"""Places you keep: one list for everyone who uses this server (there is no login)."""

from __future__ import annotations

import datetime
import math
import re
from typing import Annotated, Literal
from urllib.parse import parse_qs

from fastapi import APIRouter, HTTPException, Response
from geoalchemy2.shape import from_shape, to_shape
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from shapely.geometry import Point, Polygon
from sqlalchemy import func, select, text

from app.core.db import SessionLocal
from app.models.gis import Favourite

router = APIRouter(prefix="/favourites", tags=["favourites"])

MAX_FAVOURITES = 500
MAX_VIEW = 20_000  # an area with 500 corners is about 13,000
MAX_CORNERS = 500
# What ``URLSearchParams`` writes.
_VIEW = re.compile(r"[A-Za-z0-9=&%._+*\-]*\Z")
# A position of a link, "lat,lng", and which parameter holds it for each mode.
_POSITION_OF = {"point": "p", "area": "a", "sight": "tp"}


def _position(value: str) -> tuple[float, float] | None:
    try:
        lat, lng = (float(part) for part in value.split(","))
    except ValueError:
        return None
    if not (math.isfinite(lat) and math.isfinite(lng) and abs(lat) <= 90 and abs(lng) <= 180):
        return None
    return lng, lat


def position_of(view: str) -> tuple[float, float] | None:
    """``(lng, lat)`` of a view: its position, the middle of its area, or its target."""
    params = parse_qs(view)
    mode = params.get("m", [""])[0]
    value = params.get(_POSITION_OF.get(mode, ""), [""])[0]
    if mode != "area":
        return _position(value)
    corners = [_position(part) for part in value.split(";")[:MAX_CORNERS]]
    if len(corners) < 3 or None in corners:
        return None
    centre = Polygon(corners).centroid
    return centre.x, centre.y


def _check_view(view: str) -> str:
    mode = parse_qs(view).get("m", [""])[0]
    if not _VIEW.match(view) or mode not in _POSITION_OF:
        raise ValueError("Not a view of this app.")
    return view


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Note = Annotated[str, StringConstraints(max_length=2000)]
View = Annotated[str, Field(max_length=MAX_VIEW)]
Seen = Literal["open", "partly", "blocked"]


class _Fields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    note: Note | None = None
    visited_on: datetime.date | None = None
    seen: Seen | None = None

    @field_validator("name", "note", check_fields=False)
    @classmethod
    def _text(cls, value: str | None) -> str | None:
        if value is not None and "\x00" in value:
            raise ValueError("The text holds a character that cannot be stored.")
        return value

    @field_validator("view", check_fields=False)
    @classmethod
    def _link(cls, value: str | None) -> str | None:
        return None if value is None else _check_view(value)


class NewFavourite(_Fields):
    name: Name
    view: View


class Change(_Fields):
    name: Name | None = None
    view: View | None = None


def _geom(view: str):
    position = position_of(view)
    return None if position is None else from_shape(Point(*position), srid=4326)


def _json(row: Favourite) -> dict:
    point = None if row.geom is None else to_shape(row.geom)
    return {
        "id": row.id, "name": row.name, "view": row.view,
        "lng": None if point is None else point.x,
        "lat": None if point is None else point.y,
        "note": row.note, "visited_on": row.visited_on, "seen": row.seen,
        "created_at": row.created_at,
    }


def _find(session, favourite_id: int) -> Favourite:
    row = session.get(Favourite, favourite_id) if 0 < favourite_id < 2**31 else None
    if row is None:
        raise HTTPException(status_code=404, detail="No such favourite")
    return row


@router.get("")
def list_favourites():
    with SessionLocal() as session:
        rows = session.execute(select(Favourite).order_by(Favourite.name, Favourite.id)).scalars()
        return {"favourites": [_json(row) for row in rows]}


@router.post("", status_code=201)
def add_favourite(payload: NewFavourite, response: Response):
    """Keep a view. The same name and view again is the favourite that is there."""
    with SessionLocal() as session:
        # One at a time, so that a double request cannot add twice.
        session.execute(text("SELECT pg_advisory_xact_lock(hashtext('favourites'))"))
        row = session.execute(
            select(Favourite).where(
                Favourite.name == payload.name, Favourite.view == payload.view
            )
        ).scalars().first()
        if row is not None:
            response.status_code = 200
            return _json(row)
        count = session.execute(select(func.count()).select_from(Favourite)).scalar_one()
        if count >= MAX_FAVOURITES:
            raise HTTPException(
                status_code=409, detail=f"At most {MAX_FAVOURITES} favourites can be kept."
            )
        row = Favourite(**payload.model_dump(), geom=_geom(payload.view))
        session.add(row)
        session.commit()
        return _json(row)


@router.patch("/{favourite_id}")
def change_favourite(favourite_id: int, payload: Change):
    """Change the fields that are sent. A visit does not follow to another position."""
    changes = payload.model_dump(exclude_unset=True)
    for name in ("name", "view"):
        if name in changes and changes[name] is None:
            del changes[name]
    with SessionLocal() as session:
        row = _find(session, favourite_id)
        if "view" in changes:
            if position_of(changes["view"]) != position_of(row.view):
                row.visited_on, row.seen = None, None
            row.geom = _geom(changes["view"])
        for name, value in changes.items():
            setattr(row, name, value)
        session.commit()
        return _json(row)


@router.delete("/{favourite_id}")
def delete_favourite(favourite_id: int):
    with SessionLocal() as session:
        session.delete(_find(session, favourite_id))
        session.commit()
    return {"deleted": favourite_id}
