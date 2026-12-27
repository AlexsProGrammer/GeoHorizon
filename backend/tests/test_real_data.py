"""Optional checks against the local DEM (audit plan 01, step 5).

Set ``GEOHORIZON_TEST_DEM`` to the raster, or to the folder that holds it.
"""

from __future__ import annotations

import os
from pathlib import Path

import numpy as np
import pytest
import rasterio
from pyproj import Transformer
from rasterio.windows import Window

from app.engine.dsm_builder import crop_dem_window

DEM_NAME = "merged_oberbayern_cog.tif"


def _dem_path() -> Path:
    default = Path(__file__).resolve().parents[2] / "data" / "processed"
    path = Path(os.environ.get("GEOHORIZON_TEST_DEM") or default)
    return path / DEM_NAME if path.is_dir() else path


DEM = _dem_path()

pytestmark = [
    pytest.mark.realdata,
    pytest.mark.skipif(not DEM.is_file(), reason=f"{DEM} is missing"),
]


def _model_around(x: float, y: float):
    """Bare-terrain model: the chosen position has no OSM obstacle data."""
    from app.engine.terrain_model import Grid, TerrainModel

    with rasterio.open(DEM) as src:
        data = src.read(1).astype(np.float32)
        data[data == 0] = np.nan  # unmarked filler, until import sets nodata
        transform, crs, cell = src.transform, src.crs, src.res[0]
        row, col = src.index(x, y)

    reach = int(15_000 / cell)
    r0, r1 = max(row - reach, 0), min(row + reach, data.shape[0])
    c0, c1 = max(col - reach, 0), min(col + reach, data.shape[1])
    west, north = transform * (c0, r0)
    near = Grid(data=data[r0:r1, c0:c1], x0=west, y0=north, cell=cell)

    factor = int(50 / cell)
    rows, cols = (n // factor for n in data.shape)
    blocks = data[: rows * factor, : cols * factor].reshape(rows, factor, cols, factor)
    valid = np.isfinite(blocks).sum(axis=(1, 3))
    with np.errstate(invalid="ignore"):
        coarse = (np.nansum(blocks, axis=(1, 3)) / valid).astype(np.float32)
    far = Grid(data=coarse, x0=transform.c, y0=transform.f, cell=cell * factor)

    return TerrainModel(
        terrain=near,
        surface=near,
        building_mask=np.zeros(near.data.shape, dtype=bool),
        far=far,
        crs=crs,
        warnings=[],
    )


def test_known_open_view_to_the_west():
    pytest.importorskip("app.engine.horizon")
    from app.engine.horizon import horizon_for_observer, view_azimuths
    from app.engine.scoring import score_azimuths

    with rasterio.open(DEM) as src:
        to_dem = Transformer.from_crs("EPSG:4326", src.crs, always_xy=True)
    x, y = to_dem.transform(12.65061, 47.84367)
    horizon_m = 100_000.0

    result = horizon_for_observer(
        _model_around(x, y), x, y, 1.8, view_azimuths(270.0, 40.0), horizon_m, 10_000.0
    )

    assert np.all(result.angle_deg < 0.0)
    scored = score_azimuths(result.angle_deg, result.checked_m, 2.0, horizon_m)
    assert scored["score"] == 1.0


@pytest.mark.xfail(strict=True, reason="C6: window past the edge shifts the terrain (plan 02)")
def test_ground_height_near_the_west_edge():
    with rasterio.open(DEM) as src:
        # A cell centre 1.5 km inside the west edge, so a 10 km window sticks out.
        row, col = src.height // 2, int(1500 / src.res[0])
        x, y = src.xy(row, col)
        expected = float(src.read(1, window=Window(col, row, 1, 1))[0, 0])

    half = 10_000.0
    dem, transform, _ = crop_dem_window(str(DEM), (x - half, y - half, x + half, y + half))
    c, r = ~transform * (x, y)

    assert dem[int(r), int(c)] == pytest.approx(expected, abs=0.01)
