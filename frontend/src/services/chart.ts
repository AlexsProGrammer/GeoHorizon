/** The numbers and words of the horizon chart. */

import type { AzimuthStatus, HorizonEntry } from './api'
import { horizonStep } from './geometry'

const NAMES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

export interface ChartModel {
  left: number // azimuth at the left edge
  span: number // width of the chart in degrees
  yMin: number
  yMax: number
  /** ``offset`` is the distance in degrees from the left edge of the chart. */
  ticks: { offset: number; label: string; cardinal: boolean }[]
}

export const normalise = (azimuth: number) => ((azimuth % 360) + 360) % 360
const isFullCircle = (count: number, step: number) => count * step >= 360 - 1e-6

/** The part of the circle from ``left`` on, ``span`` degrees wide. */
export function chartModel(
  horizon: HorizonEntry[], targetDeg: number, left: number, span: number,
): ChartModel {
  const angles = horizon.flatMap((h) => (h.angle_deg === null ? [] : [h.angle_deg]))
  const every = span <= 60 ? 10 : span <= 180 ? 30 : 45

  const ticks: ChartModel['ticks'] = []
  for (let azimuth = Math.ceil(left / every) * every; azimuth <= left + span; azimuth += every) {
    const compass = normalise(azimuth) % 45 === 0
    ticks.push({
      offset: azimuth - left,
      label: compass ? NAMES[normalise(azimuth) / 45] : `${normalise(azimuth)}°`,
      cardinal: normalise(azimuth) % 90 === 0,
    })
  }
  return {
    left: normalise(left),
    span,
    yMin: Math.floor(Math.min(0, ...angles) - 1),
    yMax: Math.ceil(Math.max(targetDeg, ...angles) + 2),
    ticks,
  }
}

/**
 * The parts of the chart that the cone covers, as ``[from, to]`` offsets: two
 * when it runs over an edge of the chart.
 */
export function windowParts(
  model: Pick<ChartModel, 'left' | 'span'>, azimuth: number, fov: number,
): [number, number][] {
  if (fov >= 360) return [[0, model.span]]
  const start = normalise(azimuth - fov / 2 - model.left)
  const parts: [number, number][] = [[start, Math.min(start + fov, 360)], [0, start + fov - 360]]
  return parts
    .map(([from, to]): [number, number] => [from, Math.min(to, model.span)])
    .filter(([from, to]) => to > from)
}

/** What a drag of the chart changes. */
export type Grip = 'move' | 'left' | 'right' | 'target'

/** How close to an edge or the target line, in pixels, a drag takes hold of it. */
const GRIP_PX = 8

export function gripAt(
  model: ChartModel,
  view: { azimuth: number; fov: number },
  offset: number, // of the pointer, in degrees
  pxPerDeg: number,
  pxFromTarget: number,
): Grip | null {
  const near = (GRIP_PX + 0.5) / pxPerDeg
  if (view.fov < 360) {
    const from = (azimuth: number) =>
      Math.abs(normalise(model.left + offset - azimuth + 180) - 180)
    // The edges before the line, so that both can be reached where they cross.
    if (from(view.azimuth - view.fov / 2) <= near) return 'left'
    if (from(view.azimuth + view.fov / 2) <= near) return 'right'
  }
  if (Math.abs(pxFromTarget) <= GRIP_PX) return 'target'
  return view.fov < 360 && windowParts(model, view.azimuth, view.fov)
    .some(([from, to]) => offset >= from && offset <= to)
    ? 'move'
    : null
}

/** The direction after the window was dragged from ``start`` to ``offset``. */
export const turnedTo = (azimuth: number, start: number, offset: number) =>
  Math.round(normalise(azimuth + offset - start)) % 360

/** The width whose edge is at the pointer; the direction stays. */
export function widthTo(azimuth: number, pointerAzimuth: number): number {
  const half = Math.abs(normalise(pointerAzimuth - azimuth + 180) - 180)
  return Math.min(355, Math.max(10, Math.round((2 * half) / 5) * 5))
}

export interface Section {
  kind: 'open' | 'blocked' | 'unknown'
  from: number
  to: number
  entries: HorizonEntry[]
}

const kindOf = (status: AzimuthStatus): Section['kind'] => (status === 'tight' ? 'open' : status)

/**
 * The runs of open, blocked and unknown directions, clockwise. ``full``: the
 * entries are the whole circle, and a run continues across north.
 */
export function horizonSections(horizon: HorizonEntry[], full: boolean): Section[] {
  const step = horizonStep(horizon)
  const runs: { kind: Section['kind']; entries: HorizonEntry[] }[] = []
  for (const entry of horizon) {
    const last = runs[runs.length - 1]
    if (last?.kind === kindOf(entry.status)) last.entries.push(entry)
    else runs.push({ kind: kindOf(entry.status), entries: [entry] })
  }
  if (full && runs.length > 1 && runs[0].kind === runs[runs.length - 1].kind) {
    runs[0].entries.unshift(...runs.pop()!.entries)
  }
  const first = horizon[0]
  const last = horizon[horizon.length - 1]
  return runs.map(({ kind, entries }) => {
    const start = entries[0]
    const end = entries[entries.length - 1]
    // Each ray covers half a step to both sides, except at the edges of the view.
    const from = !full && start === first ? start.azimuth : start.azimuth - step / 2
    const to = !full && end === last ? end.azimuth : end.azimuth + step / 2
    return { kind, from: normalise(from), to: normalise(to), entries }
  })
}

const MAX_SENTENCE_RUNS = 8

/** The chart in words, for screen readers. */
export function describeHorizon(horizon: HorizonEntry[]): string {
  if (!horizon.length) return 'No horizon data.'
  const full = isFullCircle(horizon.length, horizonStep(horizon))
  const runs = horizonSections(horizon, full)
  const degrees = (value: number) => `${Math.round(value) % 360}°`
  if (runs.length === 1 && full) {
    return { open: 'Open', blocked: 'Blocked', unknown: 'Unknown' }[runs[0].kind] + ' all around.'
  }

  const parts = runs.slice(0, MAX_SENTENCE_RUNS).map(({ kind, from, to, entries }) => {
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
