/** Two or three spots side by side: their skylines in one chart, and a table. */

import type { HorizonEntry } from './api'

export const MAX_COMPARED = 3

// Validated for both grounds (dataviz checks); the dashes also tell them apart without
// colour, as in red night mode.
export const SERIES = [
  { color: '#2a78d6', dash: undefined, name: 'solid' },
  { color: '#eb6834', dash: '7 4', name: 'dashed' },
  { color: '#8b5cf6', dash: '2 3', name: 'dotted' },
]

export function compareModel(horizons: HorizonEntry[][], targetDeg: number) {
  const angles = horizons.flat().flatMap((h) => (h.angle_deg === null ? [] : [h.angle_deg]))
  return {
    yMin: Math.floor(angles.reduce((a, b) => Math.min(a, b), 0) - 1),
    yMax: Math.ceil(angles.reduce((a, b) => Math.max(a, b), targetDeg) + 2),
  }
}

/**
 * The skyline as two SVG paths: what is known, and what is uncertain because the
 * data ends early. Directions without any data are left out.
 */
export function linePaths(
  horizon: HorizonEntry[], x: (azimuth: number) => number, y: (angle: number) => number,
) {
  const paths = { known: '', unknown: '' }
  let previous: { part: keyof typeof paths; point: string } | null = null
  for (const entry of horizon) {
    if (entry.angle_deg === null) {
      previous = null
      continue
    }
    const part = entry.status === 'unknown' ? 'unknown' : 'known'
    const point = `${x(entry.azimuth)} ${y(entry.angle_deg)}`
    // A change of kind starts at the last point, so that the line has no gap.
    paths[part] += previous === null
      ? `M${point}`
      : previous.part === part ? `L${point}` : `M${previous.point}L${point}`
    previous = { part, point }
  }
  return paths
}

/** The values of one spot, for one view. */
export interface Compared {
  openShare: number | null
  highestDeg: number | null
  visibleKm2: number | null
  farthestKm: number | null
  sunset: number | null // ms
  sunsetText: string
  pathM: number | null
}

export interface CompareRow {
  label: string
  values: string[]
  best: number[] // the spots with the best value
}

const ROWS: {
  label: string
  value: (s: Compared) => number | null
  text: (s: Compared) => string
  higher: boolean // is better
}[] = [
  {
    label: 'Open share', higher: true, value: (s) => s.openShare,
    text: (s) => (s.openShare === null ? '–' : `${Math.round(s.openShare * 100)}%`),
  },
  {
    label: 'Highest obstacle', higher: false, value: (s) => s.highestDeg,
    text: (s) => (s.highestDeg === null ? '–' : `${s.highestDeg.toFixed(1)}°`),
  },
  {
    label: 'Visible ground', higher: true, value: (s) => s.visibleKm2,
    text: (s) => (s.visibleKm2 === null ? '–' : `${s.visibleKm2.toFixed(1)} km²`),
  },
  {
    label: 'Farthest point', higher: true, value: (s) => s.farthestKm,
    text: (s) => (s.farthestKm === null ? '–' : `${s.farthestKm.toFixed(1)} km`),
  },
  { label: 'Sunset', higher: true, value: (s) => s.sunset, text: (s) => s.sunsetText },
  {
    label: 'Path distance', higher: false, value: (s) => s.pathM,
    text: (s) => (s.pathM === null ? '–' : `${s.pathM} m`),
  },
]

export function compareRows(spots: Compared[]): CompareRow[] {
  return ROWS.map(({ label, value, text, higher }) => {
    const values = spots.map(value)
    const known = values.filter((v): v is number => v !== null)
    const top = higher ? Math.max(...known) : Math.min(...known)
    const best = values.flatMap((v, i) => (v === top ? [i] : []))
    return {
      label,
      values: spots.map(text),
      // Not when all are the same: there is nothing to choose.
      best: best.length === spots.length ? [] : best,
    }
  })
}
