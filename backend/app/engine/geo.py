"""Shared CRS and raster-index helpers."""

from __future__ import annotations

import math

from pyproj import CRS, Proj

# The bundled Bavarian DEM is ETRS89 / UTM zone 32N. Only used for files that
# were processed before the import started to require a CRS.
FALLBACK_CRS_EPSG = 25832


class DatasetError(ValueError):
    """The elevation dataset cannot be used."""


class OutsideDatasetError(ValueError):
    """The requested position or area has no elevation data."""


def resolve_crs(crs) -> CRS:
    """Return ``crs`` as a pyproj CRS, or the fallback when it is missing."""
    if crs is not None:
        try:
            return CRS.from_user_input(crs)
        except Exception:
            pass
    return CRS.from_epsg(FALLBACK_CRS_EPSG)


def rowcol(transform, x: float, y: float) -> tuple[int, int]:
    """(row, col) of the cell that contains the point. May lie outside the grid."""
    col, row = ~transform * (x, y)
    return math.floor(row), math.floor(col)


def meridian_convergence(crs, lng: float, lat: float) -> float:
    """Angle in degrees between grid north and true north.

    ``grid azimuth = true azimuth - meridian_convergence``.
    """
    return float(Proj(resolve_crs(crs)).get_factors(lng, lat).meridian_convergence)
