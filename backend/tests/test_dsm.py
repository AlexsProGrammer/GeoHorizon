"""Tests for the engine DSM builder (Phase 2)."""

from __future__ import annotations

import numpy as np
import pytest
import rasterio
from rasterio.transform import from_origin
from rasterio.crs import CRS
from shapely.geometry import box

from app.engine.geo import OutsideDatasetError

from app.engine.dsm_builder import (
    build_dsm,
    crop_dem_window,
    get_bounding_box,
    FOREST_DEFAULT_HEIGHT,
    BUILDING_DEFAULT_HEIGHT,
)


TEST_CRS = CRS.from_epsg(25832)
RES = 10.0  # meters per pixel


@pytest.fixture
def transform():
    return from_origin(500000, 5500000, RES, RES)


@pytest.fixture
def flat_dem(transform):
    # 100x100 flat DEM @ 0m elevation
    return np.zeros((100, 100), dtype=np.float32)


def test_get_bounding_box_centers_on_observer():
    # Observer at the CRS origin (EPSG:25832)
    x0, y0 = 500000.0, 5500000.0
    from pyproj import Transformer

    transformer = Transformer.from_crs("EPSG:25832", "EPSG:4326", always_xy=True)
    lng, lat = transformer.transform(x0, y0)

    bbox = get_bounding_box(lat, lng, radius_km=1.0, src_crs=TEST_CRS)
    cx = (bbox[0] + bbox[2]) / 2
    cy = (bbox[1] + bbox[3]) / 2
    assert abs(cx - x0) < 0.1
    assert abs(cy - y0) < 0.1
    # 2km side length in meters
    assert abs((bbox[2] - bbox[0]) - 2000.0) < 1.0
    assert abs((bbox[3] - bbox[1]) - 2000.0) < 1.0


def test_crop_dem_window_reads_subset(tmp_path):
    # Write a synthetic COG: 50x50, flat value 42
    path = tmp_path / "dem.tif"
    arr = np.full((50, 50), 42.0, dtype=np.float32)
    tfm = from_origin(500000, 5500000, RES, RES)
    with rasterio.open(
        path, "w", driver="GTiff", height=50, width=50, count=1,
        dtype="float32", crs=TEST_CRS, transform=tfm,
    ) as dst:
        dst.write(arr, 1)

    bbox = (500150.0, 5499850.0, 500250.0, 5499950.0)  # 10x10 window (100m x 100m)
    window, win_tfm, crs = crop_dem_window(str(path), bbox)
    assert window.shape == (10, 10)
    assert np.all(window == 42.0)
    assert crs.to_epsg() == 25832
    assert abs(win_tfm.a - RES) < 1e-6


def test_build_dsm_adds_obstacle_heights(flat_dem, transform):
    # One forest polygon covering the center, one building polygon (in DEM CRS)
    forest_gdf = _gdf([box(500200, 5499200, 500300, 5499300)])
    building_gdf = _gdf([box(500400, 5499400, 500500, 5499500)])

    dsm, building_mask_out = build_dsm(flat_dem, transform, building_gdf, forest_gdf, crs=TEST_CRS)

    from rasterio.features import geometry_mask
    forest_mask = ~geometry_mask(
        [box(500200, 5499200, 500300, 5499300)], out_shape=flat_dem.shape, transform=transform
    )
    building_mask = ~geometry_mask(
        [box(500400, 5499400, 500500, 5499500)], out_shape=flat_dem.shape, transform=transform
    )

    assert forest_mask.any() and building_mask.any()
    assert np.all(dsm[forest_mask] == FOREST_DEFAULT_HEIGHT)
    assert np.all(dsm[building_mask] == BUILDING_DEFAULT_HEIGHT)
    # Outside obstacles the DSM equals the (flat) DEM
    uncovered = ~forest_mask & ~building_mask
    assert np.all(dsm[uncovered] == 0.0)
    assert np.array_equal(building_mask_out, building_mask)


def test_build_dsm_reprojects_4326_to_dem_crs(flat_dem, transform):
    # Obstacles given in EPSG:4326 should be reprojected into the DEM CRS.
    from pyproj import Transformer
    t = Transformer.from_crs("EPSG:25832", "EPSG:4326", always_xy=True)
    x1, y1 = t.transform(500200, 5499200)
    x2, y2 = t.transform(500300, 5499300)
    forest_gdf = _gdf([box(x1, y1, x2, y2)], crs="EPSG:4326")

    dsm, _ = build_dsm(flat_dem, transform, None, forest_gdf, crs=TEST_CRS)
    from rasterio.features import geometry_mask
    forest_mask = ~geometry_mask(
        [box(500200, 5499200, 500300, 5499300)], out_shape=flat_dem.shape, transform=transform
    )
    assert np.all(dsm[forest_mask] == FOREST_DEFAULT_HEIGHT)


def test_build_dsm_handles_empty_obstacles(flat_dem, transform):
    dsm, _ = build_dsm(flat_dem, transform, None, None, crs=TEST_CRS)
    assert np.all(dsm == 0.0)


def _raster(path, nodata=None):
    """50 x 50 cells whose value is 100 * row + column."""
    rows, cols = np.indices((50, 50))
    arr = (100 * rows + cols).astype(np.float32)
    if nodata is not None:
        arr[25, 25] = nodata
    with rasterio.open(
        path, "w", driver="GTiff", height=50, width=50, count=1, dtype="float32",
        crs=TEST_CRS, transform=from_origin(500000, 5500000, RES, RES), nodata=nodata,
    ) as dst:
        dst.write(arr, 1)
    return arr


@pytest.mark.parametrize(
    "bbox, rows, cols",
    [
        ((499900, 5499800, 500100, 5499900), (10, 20), (0, 10)),  # west
        ((500400, 5499800, 500600, 5499900), (10, 20), (40, 50)),  # east
        ((500100, 5499900, 500200, 5500100), (0, 10), (10, 20)),  # north
        ((500100, 5499400, 500200, 5499600), (40, 50), (10, 20)),  # south
        ((500100, 5499800, 500200, 5499900), (10, 20), (10, 20)),  # inside
    ],
)
def test_crop_dem_window_is_clipped_at_the_edges(tmp_path, bbox, rows, cols):
    arr = _raster(tmp_path / "dem.tif")

    window, win_tfm, _ = crop_dem_window(str(tmp_path / "dem.tif"), bbox)

    np.testing.assert_array_equal(window, arr[slice(*rows), slice(*cols)])
    # The transform must describe the cells actually returned.
    assert win_tfm.c == 500000 + cols[0] * RES
    assert win_tfm.f == 5500000 - rows[0] * RES


def test_crop_dem_window_outside_the_raster(tmp_path):
    _raster(tmp_path / "dem.tif")
    with pytest.raises(OutsideDatasetError):
        crop_dem_window(str(tmp_path / "dem.tif"), (600000, 5499000, 601000, 5499500))


def test_crop_dem_window_returns_nan_for_missing_cells(tmp_path):
    _raster(tmp_path / "dem.tif", nodata=-9999)

    window, _, _ = crop_dem_window(str(tmp_path / "dem.tif"), (500000, 5499500, 500500, 5500000))

    assert np.isnan(window[25, 25])
    assert np.count_nonzero(np.isnan(window)) == 1


def test_build_dsm_overlap_takes_the_larger_height(flat_dem, transform):
    area = box(500200, 5499200, 500300, 5499300)
    forest = _gdf([area])
    forest["estimated_height"] = [20.0]
    building = _gdf([area])
    building["estimated_height"] = [8.0]

    dsm, _ = build_dsm(flat_dem, transform, building, forest, crs=TEST_CRS)

    assert dsm.max() == 20.0


def test_build_dsm_known_height_wins_over_default(flat_dem, transform):
    gdf = _gdf([box(500200, 5499200, 500300, 5499300), box(500400, 5499400, 500500, 5499500)])
    gdf["estimated_height"] = [7.0, None]

    dsm, _ = build_dsm(flat_dem, transform, gdf, None, crs=TEST_CRS, building_height=11.0)

    assert sorted(np.unique(dsm)) == [0.0, 7.0, 11.0]


def test_build_dsm_touches_only_thin_shapes(flat_dem, transform):
    # A 2 m strip that contains no cell centre.
    strip = box(500200, 5499201, 500300, 5499203)
    forest = _gdf([strip])
    forest["kind"] = ["forest"]
    hedge = _gdf([strip])
    hedge["kind"] = ["hedge"]

    assert build_dsm(flat_dem, transform, None, forest, crs=TEST_CRS)[0].max() == 0.0
    assert build_dsm(flat_dem, transform, None, hedge, crs=TEST_CRS)[0].max() > 0.0


def _gdf(polys, crs="EPSG:25832"):
    import geopandas as gpd
    return gpd.GeoDataFrame(geometry=list(polys), crs=crs)
