/** Turns the current settings into an API request, and checks the area limits. */

import type { Feature, Polygon } from 'geojson'
import type { AreaSearchRequest, PointRequest, ServerLimits, SightRequest } from './api'
import { estimateGridPointCount, selfIntersects } from './geometry'

/** The cone. A result has all directions, so it is applied in the browser. */
export interface ConeSettings {
  azimuth: number
  fov: number
  panoramicMode: boolean
  targetAltitudeDeg: number
}

/** A change needs a new calculation. */
export interface CalculationSettings {
  radiusKm: number
  horizonKm: number
  observerHeight: number
  treeHeight: number
  buildingHeight: number
  gridStepM: number
  skipBuildingsWater: boolean
  skipDenseForest: boolean
  maxPathDistanceM: number | null
}

export type Settings = ConeSettings & CalculationSettings

export type SearchMode = 'point' | 'area' | 'sight'

/** What "See a target" looks for. */
export interface SharedTarget {
  lng: number
  lat: number
  summit: boolean // a named peak
  name?: string
}

/** What decides whether a result is outdated: a result has all directions. */
export function calculationKey(
  request: PointRequest | AreaSearchRequest | SightRequest | null,
): string {
  if (!request || 'target' in request) return JSON.stringify(request)
  const { azimuth: _a, fov: _f, target_altitude_deg: _t, ...calculation } = request
  return JSON.stringify(calculation)
}

export const CROSSING_OUTLINE = 'The outline of the area crosses itself. Move or remove a corner.'

export interface RequestInput extends Settings {
  searchMode: SearchMode
  sightTarget?: SharedTarget | null
  sightHeight?: number
  dataset: string | null
  observer: [number, number] | null // lng, lat
  searchPolygon: Feature<Polygon> | null
}

/** ``null`` while the dataset, position, area or target is missing. */
export function buildRequest(
  input: RequestInput,
): PointRequest | AreaSearchRequest | SightRequest | null {
  if (!input.dataset) return null
  if (input.searchMode === 'sight') {
    const { searchPolygon, sightTarget } = input
    if (!searchPolygon || !sightTarget) return null
    return {
      dataset: input.dataset,
      search_area: searchPolygon.geometry,
      grid_step_m: input.gridStepM,
      skip_buildings_water: input.skipBuildingsWater,
      skip_dense_forest: input.skipDenseForest,
      max_path_distance_m: input.maxPathDistanceM,
      target: { lng: sightTarget.lng, lat: sightTarget.lat },
      target_height: input.sightHeight ?? 0,
      summit: sightTarget.summit,
      observer_height: input.observerHeight,
      tree_height: input.treeHeight,
      building_height: input.buildingHeight,
    }
  }
  const common = {
    dataset: input.dataset,
    azimuth: input.azimuth,
    fov: input.panoramicMode ? 360 : input.fov,
    target_altitude_deg: input.targetAltitudeDeg,
    horizon_km: input.horizonKm,
    radius_km: input.radiusKm,
    observer_height: input.observerHeight,
    tree_height: input.treeHeight,
    building_height: input.buildingHeight,
  }
  if (input.searchMode === 'area') {
    if (!input.searchPolygon) return null
    return {
      ...common,
      search_area: input.searchPolygon.geometry,
      grid_step_m: input.gridStepM,
      skip_buildings_water: input.skipBuildingsWater,
      skip_dense_forest: input.skipDenseForest,
      max_path_distance_m: input.maxPathDistanceM,
    }
  }
  if (!input.observer) return null
  const [lng, lat] = input.observer
  return { ...common, lng, lat }
}

/** Why the server would refuse the area, or ``null``. */
export function areaLimitError(
  polygon: Feature<Polygon> | null,
  gridStepM: number,
  limits: ServerLimits,
): string | null {
  if (!polygon) return null
  const ring = polygon.geometry.coordinates[0]
  if (selfIntersects(ring.slice(0, -1) as [number, number][])) return CROSSING_OUTLINE
  const lngs = ring.map((v) => v[0])
  const lats = ring.map((v) => v[1])
  const metresPerDegree = 111_195
  const height = (Math.max(...lats) - Math.min(...lats)) * metresPerDegree
  const width =
    (Math.max(...lngs) - Math.min(...lngs)) *
    metresPerDegree *
    Math.cos((((Math.max(...lats) + Math.min(...lats)) / 2) * Math.PI) / 180)
  if (Math.max(width, height) > limits.max_area_side_m) {
    const side = limits.max_area_side_m / 1000
    return `The area is too large; at most ${side} × ${side} km.`
  }
  const points = estimateGridPointCount(polygon, gridStepM)
  if (points > limits.max_area_points) {
    const fitting = Math.ceil(gridStepM * Math.sqrt(points / limits.max_area_points))
    return `Too many positions (limit ${limits.max_area_points.toLocaleString()}). Set the distance between positions to at least ${fitting} m.`
  }
  return null
}

/** Rays per position of an area search: always the full circle, as on the server. */
const AREA_RAYS = 180

const LOADING_S = 5

/** For an area search; ``null`` until the server has measured its speed. */
export function expectedSeconds(
  positions: number,
  raysPerS: number | null | undefined,
): number | null {
  return raysPerS ? (positions * AREA_RAYS) / raysPerS + LOADING_S : null
}

export function formatDuration(seconds: number): string {
  if (seconds >= 90) return `${Math.round(seconds / 60)} min`
  const rounded = Math.max(5, Math.round(seconds / 5) * 5)
  return rounded === 60 ? '1 min' : `${rounded} s`
}

// The progress of an area search while it scores positions (viewshed_tasks.py).
export const SCORING_START = 20
export const SCORING_END = 95

/** From the speed since ``since``; ``null`` until a tenth of the positions is done. */
export function remainingSeconds(
  since: { progress: number; at: number }, // ``at`` in milliseconds
  progress: number,
  now: number,
): number | null {
  const done = (progress - SCORING_START) / (SCORING_END - SCORING_START)
  if (done < 0.1 || progress <= since.progress) return null
  return (((SCORING_END - progress) / (progress - since.progress)) * (now - since.at)) / 1000
}
