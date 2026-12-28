"""Speed and memory of an area search on a synthetic landscape.

Run from the backend directory; no data, database or Celery is needed::

    python -m app.benchmark            # report points per second and peak memory
    python -m app.benchmark --check    # also fail on a large slowdown

The terrain is a 4,000 x 4,000 grid of hills and forest at 5 m, surrounded by a
coarse grid that reaches the full check distance.
"""

from __future__ import annotations

import argparse
import resource
import sys
import time

import numpy as np
from pyproj import CRS

from app.core.settings import VIEWSHED_THREADS
from app.engine.area_search import score_points
from app.engine.horizon import warm_up
from app.engine.terrain_model import FAR_CELL_M, Grid, TerrainModel

# Points per second with 4 threads on the development machine. CI machines are
# slower and vary, so only a drop below 1/MAX_SLOWDOWN of this fails. After an
# intended change of speed, run the benchmark and update the value.
BASELINE_POINTS_PER_S = {40.0: 500.0, 360.0: 120.0}  # by field of view
MAX_SLOWDOWN = 3.0

SIZE = 4000
CELL_M = 5.0
HORIZON_KM = 100.0
TREE_HEIGHT_M = 30.0
# South-west corner of the near grid, in UTM 32N.
WEST, SOUTH = 750_000.0, 5_290_000.0

PARAMS = {
    "azimuth": 270.0, "target_altitude_deg": 2.0, "horizon_km": HORIZON_KM,
    "radius_km": 10.0, "observer_height": 1.8,
}


def _hills(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Height in metres at offsets (x, y) from the near grid's south-west corner."""
    return (
        600.0
        + 40.0 * np.sin(x / 700.0) * np.cos(y / 900.0)
        + 15.0 * np.sin((x + y) / 230.0)
        + 150.0 * np.sin(x / 9000.0) * np.sin(y / 7000.0)
    ).astype(np.float32)


def _grid(west: float, north: float, cells: int, cell: float) -> Grid:
    offsets = (np.arange(cells, dtype=np.float32) + 0.5) * cell
    x = west - WEST + offsets
    y = north - SOUTH - offsets
    return Grid(data=_hills(x[None, :], y[:, None]), x0=west, y0=north, cell=cell)


def build_model() -> TerrainModel:
    side = SIZE * CELL_M
    terrain = _grid(WEST, SOUTH + side, SIZE, CELL_M)

    # Forest patches of 250 m covering about a quarter of the ground.
    rng = np.random.default_rng(1)
    patch = 50
    forest = np.kron(rng.random((SIZE // patch,) * 2) < 0.25, np.ones((patch, patch), bool))
    surface = Grid(
        data=terrain.data + np.where(forest, TREE_HEIGHT_M, 0.0),
        x0=terrain.x0, y0=terrain.y0, cell=CELL_M,
    )

    margin = HORIZON_KM * 1000.0
    far_cells = int((side + 2 * margin) / FAR_CELL_M)
    far = _grid(WEST - margin, SOUTH + side + margin, far_cells, FAR_CELL_M)

    return TerrainModel(
        terrain=terrain,
        surface=surface,
        building_mask=np.zeros(terrain.data.shape, dtype=bool),
        far=far,
        crs=CRS.from_epsg(25832),
        warnings=[],
    )


def observer_positions(count: int) -> list[tuple]:
    """Reproducible positions in the central 8 x 8 km."""
    centre = SIZE * CELL_M / 2.0
    offsets = np.random.default_rng(2).uniform(centre - 4000.0, centre + 4000.0, (count, 2))
    return [(WEST + x, SOUTH + y) for x, y in offsets.tolist()]


def peak_memory_mb() -> float:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / (1024.0 * 1024.0 if sys.platform == "darwin" else 1024.0)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--points", type=int, default=2000)
    parser.add_argument("--threads", type=int, default=VIEWSHED_THREADS)
    parser.add_argument(
        "--check", action="store_true",
        help=f"fail if more than {MAX_SLOWDOWN:g}x slower than the stored value",
    )
    args = parser.parse_args(argv)

    warm_up()  # compiling is not part of the measurement
    model = build_model()
    positions = observer_positions(args.points)

    slow = False
    for fov, baseline in BASELINE_POINTS_PER_S.items():
        start = time.perf_counter()
        score_points(model, positions, {**PARAMS, "fov": fov}, threads=args.threads)
        elapsed = time.perf_counter() - start
        rate = args.points / elapsed
        slow = slow or rate < baseline / MAX_SLOWDOWN

        print(f"Points      : {args.points}, {fov:g}° view, {args.threads} threads")
        print(f"Time        : {elapsed:.2f} s")
        print(f"Speed       : {rate:.0f} points/s (stored: {baseline:.0f})")
    print(f"Peak memory : {peak_memory_mb():.0f} MB")

    if args.check and slow:
        print(f"FAIL: more than {MAX_SLOWDOWN:g}x slower than a stored value")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
