/**
 * The answer of a point result, in numbers and words, for the cone as it is.
 * The server sends all directions; the rules equal those of ``scoring.py``.
 */

import type { HorizonEntry, PointView, ViewSummary } from './api'
import { horizonSections, type Section } from './chart'
import { qualityOfScore, type Goal } from './quality'
import type { View } from './skyline'

export const RAY_STEP = 0.5
const EARLY_FROM_KM = 10
const TIGHT_DEG = 0.5
const SHOWN_SECTIONS = 3

export const KIND_NAMES = ['nothing', 'hills', 'forest', 'building']

/** The entries inside the cone, clockwise from its left edge. */
export function coneEntries(
  horizon: HorizonEntry[], { azimuth, fov }: Pick<View, 'azimuth' | 'fov'>,
): HorizonEntry[] {
  if (fov >= 360) return horizon
  const rays = horizon.length
  const first = Math.ceil((azimuth - fov / 2) / RAY_STEP - 1e-9)
  const last = Math.floor((azimuth + fov / 2) / RAY_STEP + 1e-9)
  return Array.from({ length: last - first + 1 }, (_, i) =>
    horizon[(((first + i) % rays) + rays) % rays])
}

let cached: { result: PointView; target: number; horizon: HorizonEntry[] } | null = null

/** The horizon with the status of each direction for ``target``. */
export function liveHorizon(result: PointView, target: number): HorizonEntry[] {
  const { settings } = result.meta
  if (target === settings.target_altitude_deg) return result.horizon
  if (cached?.result === result && cached.target === target) return cached.horizon
  const earlyKm = Math.min(EARLY_FROM_KM, settings.horizon_km)
  const horizon = result.horizon.map((entry): HorizonEntry => {
    const angle = entry.angle_deg
    // The first matching rule wins: a block stays one even if the data ends early.
    const status =
      angle !== null && angle > target ? 'blocked'
        : angle === null || entry.checked_km < earlyKm ? 'unknown'
          : target - angle < TIGHT_DEG ? 'tight' : 'open'
    return { ...entry, status }
  })
  cached = { result, target, horizon }
  return horizon
}

const round = (value: number, places: number) =>
  Math.round(value * 10 ** places) / 10 ** places

const isFull = (count: number) => count >= 360 / RAY_STEP
const coneWidth = (count: number) => (isFull(count) ? 360 : (count - 1) * RAY_STEP)

const highestOf = (entries: HorizonEntry[]) =>
  entries.reduce<HorizonEntry | null>(
    (best, e) => (e.angle_deg !== null && (best === null || e.angle_deg > best.angle_deg!) ? e : best),
    null,
  )

const sectionsOf = (entries: HorizonEntry[]) => horizonSections(entries, isFull(entries.length))

/** Width of the widest section of a kind, in degrees; as ``largest_blocked_deg``. */
const widestOf = (sections: Section[], kind: Section['kind'], cone: number) =>
  Math.min(cone, RAY_STEP * Math.max(
    0, ...sections.filter((s) => s.kind === kind).map((s) => s.entries.length)))

/** The result fields of a position for ``view``, as the server makes them. */
export function pointSummary(result: PointView, view: View): ViewSummary {
  const entries = coneEntries(liveHorizon(result, view.target), view)
  const n = entries.length
  const unknown = entries.filter((e) => e.status === 'unknown').length
  const good = n - unknown - entries.filter((e) => e.status === 'blocked').length
  const low = good / n
  const high = (good + unknown) / n
  const angles = entries.flatMap((e) => (e.angle_deg === null ? [] : [e.angle_deg]))
  const worst = highestOf(entries)
  const sum = (value: (e: HorizonEntry) => number) => entries.reduce((total, e) => total + value(e), 0)
  const same = qualityOfScore(low) === qualityOfScore(high)
  return {
    score: unknown < n && same ? round(good / (n - unknown), 4) : null,
    score_min: round(low, 4),
    score_max: round(high, 4),
    known_fraction: round((n - unknown) / n, 4),
    mean_horizon_deg: angles.length
      ? round(angles.reduce((a, b) => a + b, 0) / angles.length, 2)
      : null,
    worst_horizon_deg: worst ? round(worst.angle_deg!, 2) : null,
    worst_azimuth: worst ? worst.azimuth : null,
    checked_km: Math.min(...entries.map((e) => e.checked_km)),
    view_distance_km: round(sum((e) => e.farthest_km) / n, 2),
    largest_blocked_deg: widestOf(sectionsOf(entries), 'blocked', coneWidth(n)),
    visible_km2: round((sum((e) => e.visible_km2) / n) * (coneWidth(n) / RAY_STEP), 3),
    ground_m: result.ground_m,
    eye_m: result.eye_m,
  }
}

/** The farthest ground that is visible inside the cone. */
export function farthestPoint(result: PointView, view: View) {
  let best: { azimuth: number; km: number } | null = null
  for (const { azimuth, farthest_km: km } of coneEntries(result.horizon, view)) {
    if (km > (best?.km ?? 0)) best = { azimuth, km }
  }
  return best
}

export interface Answer {
  verdict: string
  value: string
  score: number | null // for the colour
  reason: string | null // why there is not enough data
  sections: string
  obstacle: string
  assumption: string | null
  visible: string
  farthest: string
  widest: string
  checked: string
  relief: string
}

const degrees = (value: number) => `${Math.round(value) % 360}°`
const metres = (km: number) =>
  km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`
const percent = (share: number) => Math.round(share * 100)
const areaText = (km2: number) =>
  km2 > 0 && km2 < 0.05 ? 'under 0.1 km²' : `${km2.toFixed(1)} km²`

/** The middle of the cone faces west or east, low above the horizon. */
function occasion({ azimuth, fov, target }: View): string {
  if (fov >= 360 || target > 3) return ''
  if (azimuth >= 225 && azimuth <= 315) return ' for a sunset'
  return azimuth >= 45 && azimuth <= 135 ? ' for a sunrise' : ''
}

function verdictOf(score: number | null, view: View, goal: Goal): string {
  const quality = qualityOfScore(score)
  if (quality === 'grey') return 'Not enough data'
  if (goal === 'far') {
    return { green: 'Good far view', yellow: 'Medium view', red: 'Short view' }[quality]
  }
  return {
    green: `Good place${occasion(view)}`, yellow: 'Partly blocked', red: 'Mostly blocked',
  }[quality]
}

function sectionText(sections: Section[], view: View): string {
  const free = `free above ${view.target}°`
  const names = { open: free, blocked: 'blocked', unknown: 'unknown' }
  const capital = (text: string) => text[0].toUpperCase() + text.slice(1)
  if (sections.length === 1) {
    const where = view.fov >= 360 ? 'in every direction' : 'across the whole view'
    return capital(`${names[sections[0].kind]} ${where}`)
  }
  const parts = sections.slice(0, SHOWN_SECTIONS).map(({ kind, from, to }) =>
    `${names[kind]} from ${degrees(from)} to ${degrees(to)}`)
  const rest = sections.length - SHOWN_SECTIONS
  if (rest > 0) parts.push(`and ${rest} more section${rest > 1 ? 's' : ''}`)
  return capital(parts.join(' · '))
}

export function answerOf(result: PointView, view: View, goal: Goal): Answer {
  const { settings } = result.meta
  const entries = coneEntries(liveHorizon(result, view.target), view)
  const cone = coneWidth(entries.length)
  const summary = pointSummary(result, view)
  const sections = sectionsOf(entries)
  const score = goal === 'sky'
    ? summary.score
    : Math.min(1, summary.view_distance_km / settings.radius_km)
  const value = goal === 'far'
    ? `${summary.view_distance_km.toFixed(1)} km on average`
    : score !== null
      ? `${percent(score)}% open`
      : `${percent(summary.score_min!)}–${percent(summary.score_max!)}% open`

  const worst = highestOf(entries)
  const obstacle = worst === null
    ? 'No elevation data in this view'
    : `Highest obstacle: ${worst.angle_deg!.toFixed(1)}° at ${degrees(worst.azimuth)}, ` +
      `${metres(worst.blocker_km)} away (${KIND_NAMES[worst.kind]})`
  const assumption = !worst?.assumed
    ? null
    : worst.kind === 3
      ? `Assumes ${settings.building_height} m high buildings.`
      : `Assumes ${settings.tree_height} m high trees.`

  const circle = Math.PI * settings.radius_km ** 2 * (cone / 360)
  const farthest = farthestPoint(result, view)
  const widest = widestOf(sections, 'open', cone)
  const checked = entries.map((e) => e.checked_km)
  // Rounded down, so that it never claims more than was checked.
  const [shortest, longest] = [Math.min(...checked), Math.max(...checked)].map((km) =>
    km < 10 ? Math.floor(km * 10 + 1e-9) / 10 : Math.floor(km))
  const relief = Math.round(result.relief_m)
  return {
    verdict: verdictOf(score, view, goal),
    value,
    score,
    reason: score !== null
      ? null
      : `The elevation data ends too early in ${percent(1 - summary.known_fraction)}% of the view.`,
    sections: sectionText(sections, view),
    obstacle,
    assumption,
    visible: `${areaText(summary.visible_km2!)} (${percent(summary.visible_km2! / circle)}% of the circle)`,
    farthest: farthest ? `${farthest.km.toFixed(1)} km towards ${degrees(farthest.azimuth)}` : '–',
    widest: widest ? `${Math.round(widest)}°` : 'none',
    checked: shortest === longest ? `${shortest} km` : `${shortest}–${longest} km`,
    relief: Math.abs(relief) < 5
      ? 'Level with the surroundings'
      : `${Math.abs(relief)} m ${relief > 0 ? 'above' : 'below'} the surroundings`,
  }
}

/** The answer in a few sentences, for exports. */
export function answerText(answer: Answer): string {
  return [
    `${answer.verdict}, ${answer.value}.`,
    answer.reason,
    `${answer.sections}.`,
    `${answer.obstacle}.`,
    answer.assumption,
  ].filter(Boolean).join(' ')
}
