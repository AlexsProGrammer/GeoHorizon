"""Obstacle heights from OSM tags. ``None`` means unknown."""

from __future__ import annotations

import re

MIN_HEIGHT_M = 1.0
MAX_HEIGHT_M = 400.0

# Kinds without an entry stay unknown and get the user's default.
KIND_HEIGHTS_M = {"scrub": 4.0, "hedge": 2.0, "tree": 12.0, "tree_row": 15.0}

_HEIGHT = re.compile(r"^\s*(\d+(?:\.\d+)?)\s*(m|ft)?\s*$")


def _in_range(metres: float) -> float | None:
    return metres if MIN_HEIGHT_M <= metres <= MAX_HEIGHT_M else None


def parse_height(value) -> float | None:
    """``12``, ``12.5``, ``12 m`` or ``40 ft`` in metres."""
    if value is None:
        return None
    match = _HEIGHT.match(str(value))
    if not match:
        return None
    number = float(match.group(1))
    return _in_range(number * 0.3048 if match.group(2) == "ft" else number)


def _from_levels(value) -> float | None:
    try:
        levels = float(str(value).strip())
    except ValueError:
        return None
    return _in_range(levels * 3.0 + 2.0) if levels >= 1 else None


def obstacle_height(kind: str, height=None, levels=None) -> float | None:
    """First match wins: ``height`` tag, building levels, default of the kind."""
    parsed = parse_height(height)
    if parsed is not None:
        return parsed
    if kind == "building":
        return _from_levels(levels)
    return KIND_HEIGHTS_M.get(kind)
