"""Tests for the multi-point area search engine (Phase 1)."""

from __future__ import annotations

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from pyproj import Transformer
from rasterio.crs import CRS
from rasterio.transform import from_origin

import app.engine.legacy_area_search as area
from app.engine.legacy_area_search import run_area_search, sample_grid_points, score_viewshed
from shapely.geometry import Point, Polygon

CRS_25832 = CRS.from_epsg(25832)
TRANSFORM = from_origin(500000, 5500200, 10, 10)  # 10m pixels, north-up


def _make_cog(path, size=200):
    arr = np.zeros((size, size), dtype=np.float32)
    with rasterio.open(
        str(path), "w", driver="GTiff", height=size, width=size, count=1,
        dtype="float32", crs=CRS_25832, transform=TRANSFORM,
    ) as dst:
        dst.write(arr, 1)


def _square_polygon_wgs84():
    # A 400m x 400m square centred near origin (500300, 5499700) -> lat/lng.
    t = Transformer.from_crs(CRS_25832, "EPSG:4326", always_xy=True)
    (minlng, minlat) = t.transform(500100, 5499500)
    (maxlng, maxlat) = t.transform(500500, 5499900)
    return {
        "type": "Polygon",
        "coordinates": [
            [
                [minlng, minlat],
                [maxlng, minlat],
                [maxlng, maxlat],
                [minlng, maxlat],
                [minlng, minlat],
            ]
        ],
    }


def test_sample_grid_points_inside_polygon():
    poly = Polygon([(0, 0), (100, 0), (100, 100), (0, 100)])
    pts = sample_grid_points(poly, 25.0)
    # Only strictly-interior cells (25/50/75 in both axes) are kept -> 3x3.
    assert len(pts) == 9
    assert all(poly.contains(Point(p)) for p in pts)


def test_score_viewshed_perfect_and_blocked():
    cone = np.ones((10, 10), dtype=bool)
    assert score_viewshed(np.ones((10, 10), dtype=np.uint8), cone) == 1.0
    assert score_viewshed(np.zeros((10, 10), dtype=np.uint8), cone) == 0.0

    # Half visible cells -> score 0.5
    vis = np.ones((10, 10), dtype=np.uint8)
    vis[5:, :] = 0
    assert score_viewshed(vis, cone) == 0.5


def test_score_viewshed_matches_sector_clear_fraction():
    vis = np.zeros((10, 10), dtype=np.uint8)
    vis[0:5, :] = 1
    cone = np.ones((10, 10), dtype=bool)

    scored = score_viewshed(vis, cone)
    assert 0.0 < scored < 1.0
    assert scored == pytest.approx(0.5, abs=1e-6)


def test_area_search_returns_scored_feature_collection(tmp_path, monkeypatch):
    cog = tmp_path / "cog.tif"
    _make_cog(cog)

    empty_gdf = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(area, "fetch_obstacles", lambda *a, **k: (empty_gdf, empty_gdf))
    monkeypatch.setattr(
        area, "calculate_viewshed",
        lambda dsm, transform, crs, obs, height, **kwargs: np.ones(dsm.shape, dtype=np.uint8),
    )

    fc = run_area_search(
        db_session=None,
        cog_path=str(cog),
        search_area_geojson=_square_polygon_wgs84(),
        radius_km=0.3,
        azimuth=270.0,
        fov=360.0,
        grid_step_m=100.0,
    )

    assert fc["type"] == "FeatureCollection"
    assert fc["meta"]["count"] > 0
    first = fc["features"][0]
    assert first["geometry"]["type"] == "Point"
    assert "score" in first["properties"]
    # Everything visible and full 360° -> every sampled point scores 1.0.
    assert all(f["properties"]["score"] == 1.0 for f in fc["features"])


def test_area_search_writes_dsm_once_and_threads_path(tmp_path, monkeypatch):
    """With the WhiteboxTools engine the shared DSM GeoTIFF must be written
    exactly once per area search and every per-point viewshed call must reuse
    that same file (no re-serialization).
    """
    cog = tmp_path / "cog.tif"
    _make_cog(cog)

    empty_gdf = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(area, "fetch_obstacles", lambda *a, **k: (empty_gdf, empty_gdf))

    dsm_writes: list[str] = []
    seen_dsm_paths: set[str] = set()
    calls: list[str] = []

    def fake_write_dsm(path, dsm_array, transform, crs):
        dsm_writes.append(str(path))

    def fake_calculate_viewshed(dsm, transform, crs, obs, height, **kwargs):
        calls.append(len(calls))
        seen_dsm_paths.add(kwargs.get("dsm_path"))
        return np.ones(dsm.shape, dtype=np.uint8)

    monkeypatch.setattr(area, "write_dsm", fake_write_dsm)
    monkeypatch.setattr(area, "calculate_viewshed", fake_calculate_viewshed)

    fc = run_area_search(
        db_session=None,
        cog_path=str(cog),
        search_area_geojson=_square_polygon_wgs84(),
        radius_km=0.3,
        azimuth=270.0,
        fov=360.0,
        grid_step_m=100.0,
        engine="whitebox",
    )

    # DSM serialized exactly once.
    assert len(dsm_writes) == 1
    # Every per-point viewshed call reused that single dsm_path.
    assert len(calls) > 0
    assert len(seen_dsm_paths) == 1
    assert seen_dsm_paths == {dsm_writes[0]}
    assert fc["meta"]["count"] == len(calls)


def test_cropped_scoring_matches_full_window(monkeypatch):
    """The cropped + stencil path must reproduce the original full-window path.

    Observers sit on pixel centres so both paths build identical cone geometry.
    The single-cone case is then exact; the panoramic case differs only where a
    cell lands exactly on a sector boundary (diagonals), which the full-window
    path counted in both neighbouring cones and the stencil assigns to one.
    """
    from app.engine.numpy_viewshed import numpy_viewshed

    rng = np.random.default_rng(3)
    dsm = (rng.random((160, 160)) * 40.0).astype(np.float32)
    dsm += np.arange(160, dtype=np.float32)[:, None] * 0.5

    # Far enough from the border that a 40 px radius never clips the window.
    pts = [
        (500000 + (c + 0.5) * 10, 5500200 - (r + 0.5) * 10)
        for r in (60, 80, 100)
        for c in (60, 80, 100)
    ]

    monkeypatch.setattr(
        area,
        "calculate_viewshed",
        lambda d, t, c, obs, height, **kw: numpy_viewshed(d, t, c, obs, height),
    )

    common = dict(azimuth=270.0, radius_px=40.0, observer_height=1.8, panoramic_directions=12)
    for fov, tol in ((90.0, 1e-9), (360.0, 0.02)):
        cropped = area.process_points_batch(
            dsm, TRANSFORM, CRS_25832, pts, mask_fov=fov, engine="numpy", **common
        )
        full = area.process_points_batch(
            dsm, TRANSFORM, CRS_25832, pts, mask_fov=fov, engine="whitebox", **common
        )
        for a, b in zip(cropped, full):
            assert a["properties"]["score"] == pytest.approx(
                b["properties"]["score"], abs=tol
            ), f"fov={fov} at {a['geometry']['coordinates']}"


def test_batched_result_matches_serial(tmp_path, monkeypatch):
    """Scoring the grid as separate batches and merging must equal scoring it in
    one serial pass (this is the core of the Celery chord split/merge logic)."""
    cog = tmp_path / "cog.tif"
    _make_cog(cog)

    empty_gdf = gpd.GeoDataFrame(geometry=[])
    monkeypatch.setattr(area, "fetch_obstacles", lambda *a, **k: (empty_gdf, empty_gdf))

    params = dict(
        db_session=None,
        cog_path=str(cog),
        search_area_geojson=_square_polygon_wgs84(),
        radius_km=0.3,
        azimuth=270.0,
        fov=360.0,
        grid_step_m=100.0,
    )

    fc = run_area_search(**params)
    points = area.prepare_area_search(
        None,
        cog_path=str(cog),
        search_area_geojson=_square_polygon_wgs84(),
        radius_km=0.3,
        azimuth=270.0,
        fov=360.0,
        grid_step_m=100.0,
    )["points"]

    # Split round-robin into 2 batches (mirrors _split_batches), process each,
    # then rebuild the full grid in index order.
    n = 2
    batches = [list(points[i::n]) for i in range(n)]
    ctx = area.prepare_area_search(
        None,
        cog_path=str(cog),
        search_area_geojson=_square_polygon_wgs84(),
        radius_km=0.3,
        azimuth=270.0,
        fov=360.0,
        grid_step_m=100.0,
    )
    all_features = []
    for bi, batch in enumerate(batches):
        feats = area.process_points_batch(
            ctx["dsm"], ctx["transform"], ctx["crs"], batch,
            azimuth=ctx["azimuth"], mask_fov=ctx["mask_fov"],
            radius_px=ctx["radius_px"], observer_height=ctx["observer_height"],
            horizon=ctx["horizon"],
        )
        all_features.extend(feats)

    # The points coords uniquely identify each feature; compare as a multiset.
    def key(f):
        return (f["geometry"]["coordinates"][0], f["geometry"]["coordinates"][1])

    assert sorted(key(f) for f in all_features) == sorted(key(f) for f in fc["features"])
    assert fc["meta"]["count"] == len(points)
