"""Shared CRS helpers and dataset errors."""

from __future__ import annotations

from pyproj import CRS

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
