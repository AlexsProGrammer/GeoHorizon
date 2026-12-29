"""Terrain-RGB tile rendering for MapLibre 3D terrain.

Generates Mapbox terrain-RGB encoded PNG tiles from a DEM COG on demand, so the
map can render 3D hills and valleys. Tiles are cached to disk keyed by the COG
path + mtime + tile coordinate to avoid re-warping on every request.
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.warp import reproject
from scipy.ndimage import distance_transform_edt
from app.engine.geo import resolve_crs

__all__ = ["render_terrain_tile", "prune_cache"]

log = logging.getLogger(__name__)

WORLD_MERCADOR = 20037508.342789244
MAX_TILE_ZOOM = 15
TILE_SIZE = 256
CACHE_MAXAGE_SECONDS = 7 * 24 * 3600  # drop stale cache entries after a week


def _tile_mercator_bounds(x: int, y: int, z: int) -> tuple[float, float, float, float]:
    """Web-Mercator (EPSG:3857) bounds of a slippy-map tile (z, x, y)."""
    size = WORLD_MERCADOR * 2.0 / (1 << z)
    minx = -WORLD_MERCADOR + x * size
    maxx = -WORLD_MERCADOR + (x + 1) * size
    # y=0 is the top (north) edge, i.e. +WORLD_MERCADOR.
    maxy = WORLD_MERCADOR - y * size
    miny = WORLD_MERCADOR - (y + 1) * size
    return minx, miny, maxx, maxy


def _encode_mapbox(elev: np.ndarray) -> np.ndarray:
    """Encode elevations (m) as a standard Mapbox terrain-RGB (R,G,B) 8-bit array.

    The 24-bit integer stored in RGB is ``round((elevation_m + 10000) * 10)``
    and MapLibre decodes it back with::

        elevation = (R * 256² + G * 256 + B) * 0.1 - 10000

    (See the Mapbox terrain-RGB spec; this is what MapLibre's ``raster-dem``
    source with ``encoding: 'mapbox'`` expects.) Encoding the plain ``elev+10000``
    without the ``*10`` scale made MapLibre decode every value ~10x too small and
    shifted by +10000, producing elevations near zero / hugely negative.
    """
    shape = elev.shape
    out = np.zeros((3, *shape), dtype=np.uint8)
    valid = np.isfinite(elev) & (elev > -9000.0)
    ee = np.clip(np.rint((elev[valid] + 10000.0) * 10.0), 0.0, 16777215.0).astype(np.int64)
    out[0][valid] = (ee >> 16) & 0xFF
    out[1][valid] = (ee >> 8) & 0xFF
    out[2][valid] = ee & 0xFF
    # Invalid / no-data stays (0,0,0) which decodes to -10000 m (far below sea).
    return out


def _cache_path(cache_dir: Path, sources: list[str], x: int, y: int, z: int) -> Path:
    stamps = ";".join(f"{path}:{Path(path).stat().st_mtime:.3f}" for path in sources)
    key = hashlib.sha256(f"2;{stamps};{z}/{x}/{y}".encode()).hexdigest()[:16]
    return cache_dir / f"{key}.png"


def _warp(path: str, transform) -> np.ndarray:
    """The raster at ``path`` on the tile grid; NaN where it has no data."""
    tile = np.full((TILE_SIZE, TILE_SIZE), np.nan, dtype=np.float32)
    with rasterio.open(path) as src:
        reproject(
            source=rasterio.band(src, 1),
            destination=tile,
            src_transform=src.transform,
            src_crs=resolve_crs(src.crs),
            dst_transform=transform,
            dst_crs="EPSG:3857",
            resampling=Resampling.bilinear,
            dst_nodata=np.nan,
        )
    return tile


def _fill_nearest(tile: np.ndarray) -> np.ndarray:
    """Give missing cells the nearest height, so the map shows no cliffs."""
    missing = np.isnan(tile)
    if missing.all():
        return np.zeros_like(tile)
    if not missing.any():
        return tile
    nearest = distance_transform_edt(missing, return_distances=False, return_indices=True)
    return tile[tuple(nearest)]


def render_terrain_tile(
    cog_path: str,
    x: int,
    y: int,
    z: int,
    cache_dir: str | None = None,
    fill_paths: list[str] | tuple = (),
) -> bytes | None:
    """Render one terrain-RGB PNG tile (bytes) covering the given CRS tile.

    Cells missing in ``cog_path`` are taken from ``fill_paths``, then from the
    nearest cell. Returns ``None`` if the raster cannot be read.
    """
    z = min(z, MAX_TILE_ZOOM)

    cache_path = None
    if cache_dir:
        cache_dir_path = Path(cache_dir)
        cache_dir_path.mkdir(parents=True, exist_ok=True)  # one level per dataset
        cache_path = _cache_path(cache_dir_path, [cog_path, *fill_paths], x, y, z)
        if cache_path.exists():
            return cache_path.read_bytes()

    target_transform = from_bounds(*_tile_mercator_bounds(x, y, z), TILE_SIZE, TILE_SIZE)
    try:
        tile = _warp(cog_path, target_transform)
        for path in fill_paths:
            missing = np.isnan(tile)
            if not missing.any():
                break
            tile[missing] = _warp(path, target_transform)[missing]
    except Exception:
        log.warning("Could not render tile %s/%s/%s", z, x, y, exc_info=True)
        return None

    png_bytes = _to_png(_encode_mapbox(_fill_nearest(tile)))

    if cache_path is not None:
        temporary = cache_path.with_suffix(f".{uuid.uuid4().hex}.tmp")
        try:
            temporary.write_bytes(png_bytes)
            os.replace(temporary, cache_path)
        except OSError:
            temporary.unlink(missing_ok=True)
    return png_bytes


def _to_png(rgb: np.ndarray) -> bytes:
    """Serialize a (3, h, w) uint8 array to PNG bytes (RGB, no alpha)."""
    img = Image.fromarray(np.moveaxis(rgb, 0, -1))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def prune_cache(cache_dir: Path) -> None:
    """Delete cached tiles older than a week, and folders left empty."""
    if not cache_dir.is_dir():
        return
    now = datetime.now(timezone.utc).timestamp()
    for f in cache_dir.rglob("*"):
        try:
            if f.suffix in (".png", ".tmp") and now - f.stat().st_mtime > CACHE_MAXAGE_SECONDS:
                f.unlink(missing_ok=True)
        except OSError:
            log.warning("Could not delete %s", f, exc_info=True)
    for folder in cache_dir.iterdir():
        if folder.is_dir() and not any(folder.iterdir()):
            shutil.rmtree(folder, ignore_errors=True)
