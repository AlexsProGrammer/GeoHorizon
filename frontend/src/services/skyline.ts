/**
 * The stored 360° skylines of an area result, rated in the browser. The rules
 * equal ``backend/app/engine/skyline.py`` and ``scoring.py``; the shared
 * examples in ``backend/tests/skyline_examples.json`` check both.
 */

import type { AreaResult, ViewSummary } from './api'
import { distanceM } from './geometry'
import { QUALITY } from './quality'

export const STEP_DEG = 2
/** Ray ``k`` points to true azimuth ``k * STEP_DEG``. */
export const RAYS = 180
export const NO_ANGLE = -32768
const EARLY = 20_000 // added to the angle where the data ends too early
const EARLY_FROM = 10_000
const TIGHT_DEG = 0.5

export const LAYER_TYPES = {
  angle: Int16Array,
  blocker: Uint16Array,
  kind: Uint8Array,
  checked: Uint16Array,
  farthest: Uint16Array,
  visible: Uint16Array,
}
export type LayerName = keyof typeof LAYER_TYPES
/** Positions × ``RAYS`` values each, in the order of the features. */
export type Layers = { [K in LayerName]?: InstanceType<(typeof LAYER_TYPES)[K]> }
export const LAYER_NAMES = Object.keys(LAYER_TYPES) as LayerName[]

/** What the cone shows. A width of 360° is the full circle. */
export interface View {
  azimuth: number
  fov: number
  target: number
}

export const viewKey = ({ azimuth, fov, target }: View) =>
  `${fov >= 360 ? 0 : azimuth % 360},${fov},${target}`

/** Whether the server calculated its values for exactly this view. */
export const sameView = (view: View, settings: AreaResult['meta']['settings']) =>
  viewKey(view) ===
  viewKey({
    azimuth: settings.azimuth, fov: settings.fov, target: settings.target_altitude_deg,
  })

/** The rays inside a view, clockwise from its left edge. */
export function viewRays({ azimuth, fov }: Pick<View, 'azimuth' | 'fov'>): Int32Array {
  if (fov >= 360) return Int32Array.from({ length: RAYS }, (_, i) => i)
  const first = Math.ceil((azimuth - fov / 2) / STEP_DEG - 1e-9)
  const last = Math.floor((azimuth + fov / 2) / STEP_DEG + 1e-9)
  return Int32Array.from({ length: Math.max(0, last - first + 1) }, (_, i) =>
    (((first + i) % RAYS) + RAYS) % RAYS)
}

/** Horizon angle in degrees; NaN without any data. */
export const angleOf = (raw: number) =>
  raw === NO_ANGLE ? NaN : (raw > EARLY_FROM ? raw - EARLY : raw) / 100

export type Status = 'open' | 'tight' | 'blocked' | 'unknown'

export function statusOf(raw: number, target: number): Status {
  const angle = angleOf(raw)
  // The first matching rule wins: a block stays one even if the data ends early.
  if (angle > target) return 'blocked'
  if (raw === NO_ANGLE || raw > EARLY_FROM) return 'unknown'
  return target - angle < TIGHT_DEG ? 'tight' : 'open'
}

const colour = (score: number) =>
  Number(score >= QUALITY.yellow.min) + Number(score >= QUALITY.green.min)

/** Scores of many positions; NaN is grey. */
export interface Ratings {
  min: Float64Array // unknown directions counted as blocked
  max: Float64Array // and as open
  score: Float64Array
}

export function rate(angle: Int16Array, positions: number, view: View): Ratings {
  const rays = viewRays(view)
  const n = rays.length
  const min = new Float64Array(positions)
  const max = new Float64Array(positions)
  const score = new Float64Array(positions)
  for (let p = 0; p < positions; p++) {
    const base = p * RAYS
    let good = 0
    let unknown = 0
    for (let i = 0; i < n; i++) {
      // As ``statusOf``, written out: this runs for every ray while the cone is dragged.
      const raw = angle[base + rays[i]]
      if (raw > EARLY_FROM) {
        if ((raw - EARLY) / 100 <= view.target) unknown++
      } else if (raw === NO_ANGLE) unknown++
      else if (raw / 100 <= view.target) good++
    }
    const low = good / n
    const high = (good + unknown) / n
    min[p] = low
    max[p] = high
    score[p] = unknown < n && colour(low) === colour(high) ? good / (n - unknown) : NaN
  }
  return { min, max, score }
}

/** Width of the widest run of blocked rays of a position, in degrees. */
export function largestBlocked(
  angle: Int16Array, position: number, rays: Int32Array, target: number,
): number {
  const n = rays.length
  if (n < 2) return 0
  const full = n >= RAYS
  const width = full ? 360 : (n - 1) * STEP_DEG
  const blocked = (i: number) => statusOf(angle[position * RAYS + rays[i % n]], target) === 'blocked'
  // On a full circle, start at an open ray, so that no run is split in two.
  let start = 0
  if (full) {
    while (start < n && blocked(start)) start++
    if (start === n) return width
  }
  let run = 0
  let longest = 0
  for (let i = start; i < start + n; i++) {
    run = blocked(i) ? run + 1 : 0
    longest = Math.max(longest, run)
  }
  return longest === n ? width : Math.min(longest * STEP_DEG, width)
}

const round = (value: number, places: number) =>
  Math.round(value * 10 ** places) / 10 ** places

/** Layers that ``summarizePosition`` reads. */
export const SUMMARY_LAYERS = ['angle', 'checked', 'farthest', 'visible'] as const
export type SummaryLayers = Required<Pick<Layers, (typeof SUMMARY_LAYERS)[number]>>

export const hasLayers = <K extends LayerName>(
  layers: Layers, names: readonly K[],
): layers is Layers & Required<Pick<Layers, K>> => names.every((name) => layers[name])

/** The fields of one position that depend on the view, as the server makes them. */
export function summarizePosition(
  layers: SummaryLayers, position: number, view: View, rays = viewRays(view),
) {
  const n = rays.length
  let good = 0
  let unknown = 0
  let sum = 0
  let angles = 0
  let worst = -Infinity
  let worstRay = 0
  let checked = Infinity
  let farthest = 0
  let visible = 0
  for (const ray of rays) {
    const at = position * RAYS + ray
    const raw = layers.angle[at]
    const status = statusOf(raw, view.target)
    if (status === 'unknown') unknown++
    else if (status !== 'blocked') good++
    const angle = angleOf(raw)
    if (!Number.isNaN(angle)) {
      sum += angle
      angles++
      if (angle > worst) {
        worst = angle
        worstRay = ray
      }
    }
    checked = Math.min(checked, layers.checked[at])
    farthest += layers.farthest[at]
    visible += layers.visible[at]
  }
  const low = good / n
  const high = (good + unknown) / n
  const width = n >= RAYS ? 360 : (n - 1) * STEP_DEG
  return {
    score: unknown < n && colour(low) === colour(high) ? round(good / (n - unknown), 4) : null,
    score_min: round(low, 4),
    score_max: round(high, 4),
    known_fraction: round((n - unknown) / n, 4),
    mean_horizon_deg: angles ? round(sum / angles, 2) : null,
    worst_horizon_deg: angles ? round(worst, 2) : null,
    worst_azimuth: angles ? worstRay * STEP_DEG : null,
    checked_km: round(checked / 100, 2),
    view_distance_km: round(farthest / n / 100, 2),
    largest_blocked_deg: round(largestBlocked(layers.angle, position, rays, view.target), 2),
    visible_km2: round((visible / n) * 0.001 * (width / STEP_DEG), 3),
  }
}

let cached: { result: AreaResult; layers: Layers; key: string; live: AreaResult } | null = null

/**
 * The result as it looks through ``view``: the server's own values for the view
 * it was asked for, otherwise rated from the layers. ``null`` while they load.
 */
export function liveResult(result: AreaResult, layers: Layers, view: View): AreaResult | null {
  if (sameView(view, result.meta.settings)) return result
  if (!hasLayers(layers, SUMMARY_LAYERS)) return null
  const key = viewKey(view)
  // The list, the markers and the map ask for the same one.
  if (cached?.result === result && cached.layers === layers && cached.key === key) {
    return cached.live
  }
  const rays = viewRays(view)
  const features = result.features.map((feature, i) => {
    if (feature.properties.ground_m === null) return feature
    const properties: ViewSummary = { ...feature.properties, ...summarizePosition(layers, i, view, rays) }
    // Only calculated for the view that was asked for.
    delete properties.score_range
    return { ...feature, properties }
  })
  const live = { ...result, features }
  cached = { result, layers, key, live }
  return live
}

/** The index of the position of the grid cell at ``(lng, lat)``, or ``null``. */
export function nearestPosition(result: AreaResult, lng: number, lat: number): number | null {
  // Just over half the diagonal of a cell.
  const reach = result.meta.settings.grid_step_m * 0.75
  const scale = Math.cos((lat * Math.PI) / 180)
  let nearest: number | null = null
  let best = Infinity
  result.features.forEach(({ geometry: { coordinates: [x, y] } }, i) => {
    const d = ((x - lng) * scale) ** 2 + (y - lat) ** 2
    if (d < best) [best, nearest] = [d, i]
  })
  if (nearest === null) return null
  return distanceM(result.features[nearest].geometry.coordinates, [lng, lat]) <= reach
    ? nearest
    : null
}
