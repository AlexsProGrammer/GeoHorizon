"""Ray kernels: horizon angle and visibility of one observer per azimuth."""

from __future__ import annotations

import math
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from numba import njit
from pyproj import CRS, Proj, Transformer

from app.engine.geo import OutsideDatasetError
from app.engine.terrain_model import Grid, TerrainModel

EFFECTIVE_DIAMETER_M = 2.0 * 6_371_000.0 / (1.0 - 0.13)  # curvature + refraction
CLEAR, GRAZING, BLOCKED, UNKNOWN = 0, 1, 2, 3
# Ground hidden by less than this still shows a person standing on it.
GRAZING_MARGIN_M = 2.0


@njit(nogil=True, cache=True)
def _bilinear(a, row, col):
    """row/col are corner-based (0.5 = centre of first cell). NaN if unavailable."""
    row -= 0.5
    col -= 0.5
    r = int(math.floor(row)); c = int(math.floor(col))
    if r < 0 or c < 0 or r + 1 >= a.shape[0] or c + 1 >= a.shape[1]:
        return np.nan
    fr = row - r; fc = col - c
    top = a[r, c] * (1.0 - fc) + a[r, c + 1] * fc
    bottom = a[r + 1, c] * (1.0 - fc) + a[r + 1, c + 1] * fc
    return top * (1.0 - fr) + bottom * fr


@njit(nogil=True, cache=True)
def _surface(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px, x, y):
    z = _bilinear(near, (n_y0 - y) / n_px, (x - n_x0) / n_px)
    if math.isnan(z):
        z = _bilinear(far, (f_y0 - y) / f_px, (x - f_x0) / f_px)
    return z


@njit(nogil=True, cache=True)
def trace_horizon(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px,
                  x, y, eye, grid_az_rad, max_m, view_m,
                  out_angle, out_blocker, out_checked, out_view, out_visible):
    """``out_visible``: ground visible within ``view_m``, in m² per radian of ray width."""
    for i in range(grid_az_rad.size):
        s = math.sin(grid_az_rad[i]); c = math.cos(grid_az_rad[i])
        best = -1e18; blocker = 0.0; checked = 0.0; view = 0.0; visible = 0.0
        d = n_px
        while d <= max_m:
            z = _surface(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px, x + s * d, y + c * d)
            if math.isnan(z):
                break
            slope = (z - d * d / EFFECTIVE_DIAMETER_M - eye) / d
            step = n_px if d < 2000.0 else max(n_px, d / 400.0)
            if slope >= best:
                best = slope; blocker = d
                if d <= view_m:
                    view = d
                    visible += d * step
            checked = d
            d += step
        out_angle[i] = math.degrees(math.atan(best)) if checked > 0.0 else np.nan
        out_blocker[i] = blocker; out_checked[i] = checked; out_view[i] = view
        out_visible[i] = visible


@njit(nogil=True, cache=True)
def trace_profile(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px,
                  x, y, eye, grid_az_rad, radius_m, spacing_m, margin_m, out_state):
    """out_state: (rays, floor(radius/spacing)) uint8; column k is distance (k+1)*spacing."""
    out_state[:] = UNKNOWN
    for i in range(grid_az_rad.size):
        s = math.sin(grid_az_rad[i]); c = math.cos(grid_az_rad[i])
        best = -1e18; k = 0; n = 1
        while True:
            d = n * n_px
            if d > radius_m or k >= out_state.shape[1]:
                break
            z = _surface(near, n_x0, n_y0, n_px, far, f_x0, f_y0, f_px, x + s * d, y + c * d)
            if math.isnan(z):
                break
            slope = (z - d * d / EFFECTIVE_DIAMETER_M - eye) / d
            hidden_m = (best - slope) * d
            state = CLEAR if hidden_m <= 0.01 else (GRAZING if hidden_m <= margin_m else BLOCKED)
            if slope > best:
                best = slope
            while k < out_state.shape[1] and d >= (k + 1) * spacing_m - 0.5 * n_px:
                out_state[i, k] = state
                k += 1
            n += 1


@dataclass(frozen=True)
class HorizonResult:
    """One value per azimuth."""

    angle_deg: np.ndarray  # NaN where there is no data at all
    blocker_m: np.ndarray
    checked_m: np.ndarray
    view_m: np.ndarray  # farthest visible ground within the view range
    visible_m: np.ndarray  # visible ground within the view range, m² per radian


def view_azimuths(azimuth: float, fov: float, step: float = 0.5) -> np.ndarray:
    """True azimuths of the rays. A directional view includes both edges."""
    if fov >= 360.0:
        return np.arange(math.ceil(360.0 / step - 1e-9)) * step
    count = max(1, math.ceil(fov / step - 1e-9)) + 1
    return np.linspace(azimuth - fov / 2.0, azimuth + fov / 2.0, count) % 360.0


@lru_cache(maxsize=8)
def _projections(crs: CRS) -> tuple[Proj, Transformer]:
    return Proj(crs), Transformer.from_crs(crs, "EPSG:4326", always_xy=True)


def convergences(crs: CRS, lng, lat) -> np.ndarray:
    """Meridian convergence in degrees at each WGS84 position."""
    factors = _projections(crs)[0].get_factors(lng, lat)
    return np.asarray(factors.meridian_convergence, dtype=float)


def to_grid_azimuth(true_az: np.ndarray, crs: CRS, lng: float, lat: float) -> np.ndarray:
    return (np.asarray(true_az, dtype=float) - convergences(crs, lng, lat)) % 360.0


def to_wgs84(crs: CRS, x, y):
    return _projections(crs)[1].transform(x, y)


def ground_height(grid: Grid, x: float, y: float) -> float:
    """Ground at ``(x, y)``, or NaN when the cell there has no data."""
    row = math.floor((grid.y0 - y) / grid.cell)
    col = math.floor((x - grid.x0) / grid.cell)
    if not (0 <= row < grid.data.shape[0] and 0 <= col < grid.data.shape[1]):
        return math.nan
    cell_value = float(grid.data[row, col])
    if math.isnan(cell_value):
        return math.nan
    z = _bilinear(grid.data, (grid.y0 - y) / grid.cell, (x - grid.x0) / grid.cell)
    # Next to the edge or a gap there are no four neighbours to interpolate.
    return cell_value if math.isnan(z) else float(z)


@lru_cache(maxsize=64)
def _last_sample(cell: float, max_m: float) -> float:
    """Distance of the last sample of a ray that never runs out of data."""
    d = last = cell
    while d <= max_m:
        last = d
        d += cell if d < 2000.0 else max(cell, d / 400.0)
    return last


def _grid_args(model: TerrainModel, grid: Grid) -> tuple:
    far = model.far
    return (grid.data, grid.x0, grid.y0, grid.cell, far.data, far.x0, far.y0, far.cell)


def trace_into(model: TerrainModel, x: float, y: float, eye: float, grid_az_rad: np.ndarray,
               horizon_m: float, view_m: float, out: HorizonResult) -> None:
    """``trace_horizon`` into preallocated arrays, without any coordinate conversion."""
    trace_horizon(*_grid_args(model, model.surface), x, y, eye, grid_az_rad, horizon_m, view_m,
                  out.angle_deg, out.blocker_m, out.checked_m, out.view_m, out.visible_m)
    # The step grows with distance, so a complete ray ends short of the horizon.
    out.checked_m[out.checked_m >= _last_sample(model.surface.cell, horizon_m)] = horizon_m


def empty_result(rays: int) -> HorizonResult:
    return HorizonResult(*(np.empty(rays) for _ in range(5)))


def _observer(model: TerrainModel, x: float, y: float, observer_height: float) -> float:
    ground = ground_height(model.terrain, x, y)
    if math.isnan(ground):
        raise OutsideDatasetError("The observer position has no elevation data.")
    return ground + observer_height


def _grid_radians(model: TerrainModel, x: float, y: float, azimuths: np.ndarray) -> np.ndarray:
    lng, lat = to_wgs84(model.crs, x, y)
    return np.radians(to_grid_azimuth(azimuths, model.crs, lng, lat))


def horizon_for_observer(model: TerrainModel, x: float, y: float, observer_height: float,
                         azimuths: np.ndarray, horizon_m: float, view_m: float) -> HorizonResult:
    """Horizon along the true ``azimuths``, seen from ``(x, y)`` in the model CRS."""
    eye = _observer(model, x, y, observer_height)
    out = empty_result(len(azimuths))
    trace_into(model, x, y, eye, _grid_radians(model, x, y, azimuths), horizon_m, view_m, out)
    return out


def profile_states(model: TerrainModel, x: float, y: float, observer_height: float,
                   azimuths: np.ndarray, radius_m: float, spacing_m: float) -> np.ndarray:
    """State of the ground every ``spacing_m`` along each true azimuth."""
    eye = _observer(model, x, y, observer_height)
    states = np.empty((len(azimuths), int(radius_m // spacing_m)), dtype=np.uint8)
    trace_profile(*_grid_args(model, model.surface), x, y, eye,
                  _grid_radians(model, x, y, azimuths),
                  # Half a cell more, so that a ring on the radius itself is reached.
                  radius_m + 0.5 * model.surface.cell, spacing_m, GRAZING_MARGIN_M, states)
    return states


def warm_up() -> None:
    """Compile (or load from cache) both kernels before the first request."""
    data = np.zeros((8, 8), dtype=np.float32)
    grid = (data, 0.0, 8.0, 1.0)
    az = np.zeros(1)
    out = empty_result(1)
    trace_horizon(*grid, *grid, 4.0, 4.0, 1.0, az, 2.0, 2.0,
                  out.angle_deg, out.blocker_m, out.checked_m, out.view_m, out.visible_m)
    trace_profile(*grid, *grid, 4.0, 4.0, 1.0, az, 2.0, 1.0, GRAZING_MARGIN_M,
                  np.empty((1, 2), dtype=np.uint8))
