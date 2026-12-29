/** Scores, filters and the ranked list of an area result. */

import type { AreaResult, ViewSummary } from './api'
import { distanceM } from './geometry'
import type { FarMeasure } from './heatmap'
import { QUALITY, qualityOfScore, type Goal, type SpotFilters } from './quality'

export const BEST_COUNT = 10

/** 0–1 for the chosen goal, ``null`` without enough data. */
export function goalScore(p: ViewSummary, goal: Goal, radiusKm: number): number | null {
  if (goal === 'sky') return p.score
  return p.ground_m === null ? null : Math.min(1, p.view_distance_km / radiusKm)
}

/** "60–90%" when the colour depends on the assumed tree height, else ``null``. */
export function treeHeightRange({ score_range: range }: ViewSummary): string | null {
  if (!range || qualityOfScore(range[0]) === qualityOfScore(range[1])) return null
  return `${Math.round(range[0] * 100)}–${Math.round(range[1] * 100)}%`
}

export function passesFilters(p: ViewSummary, { minScore, maxBlockedDeg }: SpotFilters): boolean {
  if (minScore !== null && (p.score === null || p.score < minScore)) return false
  if (maxBlockedDeg === null) return true
  return p.largest_blocked_deg !== null && p.largest_blocked_deg <= maxBlockedDeg
}

/**
 * Indices of the best spots of ``result``, which is the one of the view shown.
 * ``byServer``: that is the view the server ranked itself, so without filters
 * its list is taken. Otherwise the same rule is applied here.
 */
export function rankSpots(
  result: AreaResult,
  goal: Goal,
  filters: SpotFilters,
  byServer = true,
  measure: FarMeasure = 'distance',
): number[] {
  const byArea = goal === 'far' && measure === 'area'
  if (byServer && !byArea && filters.minScore === null && filters.maxBlockedDeg === null) {
    return goal === 'sky' ? result.best : result.best_view
  }
  // The raw distance, not the capped score, decides between far views.
  const value = (p: ViewSummary) =>
    goal === 'sky'
      ? p.score === null ? null : (p.score_min ?? p.score)
      : p.ground_m === null ? null : byArea ? (p.visible_km2 ?? null) : p.view_distance_km
  const candidates = result.features
    .map((feature, index) => ({ feature, index, value: value(feature.properties) }))
    .filter((c) => c.value !== null && passesFilters(c.feature.properties, filters))
    .sort(
      (a, b) =>
        b.value! - a.value! ||
        (a.feature.properties.mean_horizon_deg ?? Infinity) -
          (b.feature.properties.mean_horizon_deg ?? Infinity) ||
        a.index - b.index,
    )

  const apart = Math.max(3 * result.meta.settings.grid_step_m, 200)
  const chosen: typeof candidates = []
  for (const candidate of candidates) {
    const at = candidate.feature.geometry.coordinates
    if (chosen.every((c) => distanceM(c.feature.geometry.coordinates, at) >= apart)) {
      chosen.push(candidate)
      if (chosen.length === BEST_COUNT) break
    }
  }
  return chosen.map((c) => c.index)
}

export const reachesGreen = (scores: (number | null)[]) =>
  scores.some((score) => score !== null && score >= QUALITY.green.min)
