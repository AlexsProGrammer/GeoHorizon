"""DSM (Digital Surface Model) builder.

Extracts a localized DEM window from a Cloud Optimized GeoTIFF (COG) and
overlays PostGIS obstacle geometries (buildings + forests) onto the terrain.
"""

from __future__ import annotations

import math
from typing import Any

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from rasterio import features
from rasterio.windows import Window, from_bounds
from rasterio.windows import transform as window_transform

from app.engine.geo import OutsideDatasetError

__all__ = [
    "crop_dem_window",
    "fetch_obstacles",
    "build_dsm",
    "forest_mask",
]

FOREST_DEFAULT_HEIGHT = 25.0
BUILDING_DEFAULT_HEIGHT = 15.0
# Narrow shapes: they would mostly miss every cell centre without all_touched.
THIN_KINDS = ("tree", "tree_row", "hedge")


def crop_dem_window(cog_path: str, bbox: tuple) -> tuple[np.ndarray, Any, Any]:
    """Read only the DEM window covering ``bbox`` (in src CRS units).

    The window is clipped to the raster, and missing cells are NaN. Returns
    ``(elevation_array, affine_transform, crs)``. Raises ``OutsideDatasetError``
    when ``bbox`` does not overlap the raster.
    """
    # Unpacking the blocks is most of the time, and they are independent.
    with rasterio.open(cog_path, num_threads="all_cpus") as src:
        w = from_bounds(*bbox, transform=src.transform)
        c0 = max(math.floor(w.col_off), 0)
        r0 = max(math.floor(w.row_off), 0)
        c1 = min(math.ceil(w.col_off + w.width), src.width)
        r1 = min(math.ceil(w.row_off + w.height), src.height)
        if c1 <= c0 or r1 <= r0:
            raise OutsideDatasetError("The selected area is outside the elevation data.")
        window = Window.from_slices((r0, r1), (c0, c1))
        data = src.read(1, window=window).astype(np.float32)
        if src.nodata is not None:
            data[data == src.nodata] = np.nan
        return data, window_transform(window, src.transform), src.crs


def fetch_obstacles(db_session, bbox_polygon) -> tuple[gpd.GeoDataFrame, gpd.GeoDataFrame]:
    """Query the ``buildings`` and ``forests`` PostGIS tables intersecting the
    bbox polygon (EPSG:4326). Returns ``(buildings_gdf, forests_gdf)``.
    """
    wkt = getattr(bbox_polygon, "wkt", str(bbox_polygon))
    bind = db_session.get_bind()

    # NOTE on the two SQL details below:
    #  - geopandas.read_postgis parses the geometry column with
    #    ``shapely.wkb.loads(..., hex=True)``, i.e. it expects EWKB encoded as
    #    hex text, NOT human-readable WKT. Hence ST_AsHexEWKB(geom).
    #  - read_postgis passes ``params`` straight to psycopg2 (via
    #    ``exec_driver_sql``), which uses pyformat placeholders (``%(name)s``),
    #    not SQLAlchemy's ``:name`` syntax.
    # A height entered by hand has priority over the one from OpenStreetMap.
    select = (
        "SELECT o.id, o.name, {kind}COALESCE(h.height, o.estimated_height) AS estimated_height, "
        "ST_AsHexEWKB(o.geom) AS geom FROM {table} AS o "
        "LEFT JOIN height_overrides AS h ON h.osm_type = o.osm_type AND h.osm_id = o.osm_id "
        "WHERE ST_Intersects(o.geom, ST_GeomFromText(%(wkt)s, 4326))"
    )
    buildings_sql = select.format(table="buildings", kind="")
    forests_sql = select.format(table="forests", kind="o.kind, ")

    buildings_gdf = gpd.read_postgis(
        buildings_sql, bind, geom_col="geom", crs="EPSG:4326", params={"wkt": wkt}
    )
    forests_gdf = gpd.read_postgis(
        forests_sql, bind, geom_col="geom", crs="EPSG:4326", params={"wkt": wkt}
    )
    return buildings_gdf, forests_gdf


def _rasterize_obstacles(
    gdf: gpd.GeoDataFrame | None,
    transform,
    out_shape: tuple,
    crs,
    default_height: float,
) -> np.ndarray:
    """Rasterize polygons into a height grid. Overlaps keep the larger height."""
    mask = np.zeros(out_shape, dtype=np.float32)
    if gdf is None or gdf.empty:
        return mask

    if crs is not None and gdf.crs is not None and gdf.crs.to_epsg() != crs.to_epsg():
        gdf = gdf.to_crs(crs)

    if "estimated_height" in gdf.columns:
        # Known heights in steps of 0.1 m, as the prepared raster stores them.
        known = pd.to_numeric(gdf["estimated_height"]).astype(float).round(1)
        heights = known.fillna(default_height).to_numpy(float)
    else:
        heights = np.full(len(gdf), float(default_height))
    thin = gdf["kind"].isin(THIN_KINDS).to_numpy() if "kind" in gdf.columns else np.zeros(len(gdf), bool)

    for all_touched in (False, True):
        shapes = [
            (geom, float(h))
            for geom, h, is_thin in zip(gdf.geometry, heights, thin)
            if is_thin == all_touched and not geom.is_empty
        ]
        if not shapes:
            continue
        # Later shapes overwrite earlier ones, so paint the highest last.
        shapes.sort(key=lambda item: item[1])
        layer = features.rasterize(
            shapes,
            out_shape=out_shape,
            transform=transform,
            fill=0,
            all_touched=all_touched,
            dtype=np.float32,
        )
        np.maximum(mask, layer, out=mask)
    return mask


def build_dsm(
    dem_array: np.ndarray,
    transform,
    buildings_gdf: gpd.GeoDataFrame | None,
    forests_gdf: gpd.GeoDataFrame | None,
    crs=None,
    tree_height: float = FOREST_DEFAULT_HEIGHT,
    building_height: float = BUILDING_DEFAULT_HEIGHT,
) -> tuple[np.ndarray, np.ndarray]:
    """Combine the DEM with rasterized obstacle heights element-wise.

    ``dsm = dem + max(vegetation, building)``. Known obstacle heights are used;
    ``tree_height`` and ``building_height`` apply to objects without one.
    Returns ``(dsm, building_mask)``. Missing terrain stays NaN.
    """
    out_shape = dem_array.shape
    vegetation = _rasterize_obstacles(forests_gdf, transform, out_shape, crs, tree_height)
    buildings = _rasterize_obstacles(buildings_gdf, transform, out_shape, crs, building_height)
    dsm = dem_array.astype(np.float32) + np.maximum(vegetation, buildings)
    return dsm, buildings > 0


def forest_mask(forests_gdf: gpd.GeoDataFrame | None, transform, out_shape: tuple, crs) -> np.ndarray:
    """Cells inside a forest, without scrub, single trees, tree rows and hedges."""
    if forests_gdf is None or forests_gdf.empty or "kind" not in forests_gdf.columns:
        return np.zeros(out_shape, dtype=bool)
    forests = forests_gdf[forests_gdf["kind"] == "forest"]
    return _rasterize_obstacles(forests, transform, out_shape, crs, FOREST_DEFAULT_HEIGHT) > 0
