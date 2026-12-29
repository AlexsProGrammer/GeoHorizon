/** Answers of the backend that more than one test needs. */

import type { AreaResult } from '../src/services/api'

const spot = (lng: number, lat: number, score: number, cell: number) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: [lng, lat] },
  properties: {
    score, cell, known_fraction: 1, mean_horizon_deg: 1, worst_horizon_deg: 3, worst_azimuth: 270,
    checked_km: 20, view_distance_km: 5, largest_blocked_deg: 0, ground_m: 500, eye_m: 501.8,
  },
})

export const areaResult: AreaResult = {
  type: 'FeatureCollection',
  features: [spot(12.56, 47.96, 0.9, 3), spot(12.58, 47.96, 0.5, 4), spot(12.59, 47.97, 0.1, 2)],
  best: [0, 1],
  best_view: [1, 0],
  meta: {
    settings: {
      dataset: 'dem.tif', azimuth: 270, fov: 40, target_altitude_deg: 2, horizon_km: 100,
      radius_km: 10, observer_height: 1.8, tree_height: 30, building_height: 15,
      search_area: { type: 'Polygon', coordinates: [] }, grid_step_m: 50,
      skip_buildings_water: true, skip_dense_forest: false, max_path_distance_m: null,
    },
    count: 3,
    skipped: {},
    warnings: [],
    grid: {
      step_m: 50, cols: 3, rows: 2,
      corners: [[12.55, 47.975], [12.60, 47.975], [12.60, 47.955], [12.55, 47.955]],
    },
    layers: { rays: 180, types: {} },
  },
}
