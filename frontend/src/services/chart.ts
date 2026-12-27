/** The numbers and words of the horizon chart. */

import type { AzimuthStatus, HorizonEntry } from './api'
import { horizonStep } from './geometry'

const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

export interface ChartModel {
  step: number // degrees between two rays
  span: number // width of the chart in degrees
  yMin: number
  yMax: number
  /** ``offset`` is the distance in degrees from the left edge of the chart. */
  ticks: { offset: number; label: string; cardinal: boolean }[]
}

const normalise = (azimuth: number) => ((azimuth % 360) + 360) % 360
const isFullCircle = (count: number, step: number) => count * step >= 360 - 1e-6

/**
 * The chart starts at the left edge of the view, so a view across north is not
 * split. Ray ``i`` is at ``offset = (i + 0.5) * step``.
 */
export function chartModel(horizon: HorizonEntry[], targetDeg: number): ChartModel {
  const step = horizonStep(horizon)
  const span = Math.max(step, horizon.length * step)
  const angles = horizon.flatMap((h) => (h.angle_deg === null ? [] : [h.angle_deg]))
  const left = normalise((horizon[0]?.azimuth ?? 0) - step / 2)
  const every = span <= 60 ? 10 : span <= 180 ? 30 : 45

  const ticks: ChartModel['ticks'] = []
  for (let azimuth = Math.ceil(left / every) * every; azimuth <= left + span; azimuth += every) {
    const compass = azimuth % 45 === 0
    ticks.push({
      offset: azimuth - left,
      label: compass ? NAMES[normalise(azimuth) / 45] : `${normalise(azimuth)}°`,
      cardinal: azimuth % 90 === 0,
    })
  }
  return {
    step,
    span,
    yMin: Math.floor(Math.min(0, ...angles) - 1),
    yMax: Math.ceil(Math.max(targetDeg, ...angles) + 2),
    ticks,
  }
}

type Kind = 'open' | 'blocked' | 'unknown'
const kindOf = (status: AzimuthStatus): Kind => (status === 'tight' ? 'open' : status)

interface Run {
  kind: Kind
  entries: HorizonEntry[]
}

const MAX_SENTENCE_RUNS = 8

/** The chart in words, for screen readers. */
export function describeHorizon(horizon: HorizonEntry[]): string {
  if (!horizon.length) return 'No horizon data.'
  const step = horizonStep(horizon)
  const full = isFullCircle(horizon.length, step)
  const runs: Run[] = []
  for (const entry of horizon) {
    const last = runs[runs.length - 1]
    if (last?.kind === kindOf(entry.status)) last.entries.push(entry)
    else runs.push({ kind: kindOf(entry.status), entries: [entry] })
  }
  // On a full circle a section continues across north.
  if (full && runs.length > 1 && runs[0].kind === runs[runs.length - 1].kind) {
    runs[0].entries.unshift(...runs.pop()!.entries)
  }

  const degrees = (value: number) => `${Math.round(normalise(value)) % 360}°`
  const first = horizon[0]
  const last = horizon[horizon.length - 1]
  if (runs.length === 1 && full) {
    return { open: 'Open', blocked: 'Blocked', unknown: 'Unknown' }[runs[0].kind] + ' all around.'
  }

  const parts = runs.slice(0, MAX_SENTENCE_RUNS).map(({ kind, entries }) => {
    const start = entries[0]
    const end = entries[entries.length - 1]
    // Each ray covers half a step to both sides, except at the edges of the view.
    const from = !full && start === first ? start.azimuth : start.azimuth - step / 2
    const to = !full && end === last ? end.azimuth : end.azimuth + step / 2
    const range = `from ${degrees(from)} to ${degrees(to)}`
    if (kind !== 'blocked') return `${kind} ${range}`
    const highest = entries.reduce((a, b) => ((b.angle_deg ?? -90) > (a.angle_deg ?? -90) ? b : a))
    return `blocked ${range} by terrain or an obstacle ${highest.blocker_km.toFixed(1)} km away`
  })
  if (runs.length > MAX_SENTENCE_RUNS) {
    parts.push(`and ${runs.length - MAX_SENTENCE_RUNS} more sections`)
  }
  const sentence = parts.join(', ')
  return `${sentence[0].toUpperCase()}${sentence.slice(1)}.`
}
