"""Where obstacle data is missing."""

from __future__ import annotations

import shapely
from geoalchemy2.shape import to_shape
from sqlalchemy import select

from app.models.gis import Dataset

MESSAGES = {
    "NO_OBSTACLE_DATA": "No buildings or forests are imported for this area.",
    "PARTIAL_OBSTACLE_DATA": "Buildings and forests are imported for only part of this area.",
}


def coverage_warnings(session, area) -> list[dict]:
    """Warnings for ``area``, a shapely geometry in WGS84."""
    rows = session.execute(select(Dataset.coverage).where(Dataset.kind == "obstacles")).scalars()
    covered = shapely.union_all([to_shape(row) for row in rows])
    if not covered.intersects(area):
        code = "NO_OBSTACLE_DATA"
    elif not covered.covers(area):
        code = "PARTIAL_OBSTACLE_DATA"
    else:
        return []
    return [{"code": code, "message": MESSAGES[code]}]
