/** From where the target can be seen: the image, the position under the pointer, words. */

import type { AreaGrid, SightResult } from './api'
import { distanceM } from './geometry'
import { BORDERS, heatmapPixels, NIGHT_NO_DATA, NIGHT_STEPS } from './heatmap'

export const SIGHT_UNKNOWN = 3

// Steps of the heatmap: the more the line is missed, the darker.
const COLOURS = ['#7f1d1d', '#dc2626', '#f87171', '#f87171', '#eab308', '#eab308', '#22c55e']
const stepOf = (state: number, missed: number) =>
  state === 0 ? 6 : state === 1 ? 4 : missed >= 50 ? 0 : missed >= 10 ? 1 : 2

export const SIGHT_LEGEND = [
  { color: COLOURS[6], label: 'Visible' },
  { color: COLOURS[4], label: 'Barely visible' },
  { color: COLOURS[2], label: 'Hidden, missed by under 10 m' },
  { color: COLOURS[1], label: '10 to 50 m' },
  { color: COLOURS[0], label: 'more than 50 m' },
  { color: '#9ca3af', label: 'Not enough data' },
]

export function sightPixels(result: SightResult, red: boolean) {
  const values = Float64Array.from(result.states, (state, i) =>
    state === SIGHT_UNKNOWN ? NaN : BORDERS[stepOf(state, result.missed_m[i] ?? 0)])
  return heatmapPixels(result.meta.grid, result.cells, values, {
    palette: red ? NIGHT_STEPS : COLOURS, noData: red ? NIGHT_NO_DATA : undefined,
  })
}

/** The middle of a grid cell, placed by the four corners of the grid. */
export function cellCentre({ cols, rows, corners }: AreaGrid, cell: number): [number, number] {
  const u = ((cell % cols) + 0.5) / cols
  const v = (Math.floor(cell / cols) + 0.5) / rows
  const [nw, ne, se, sw] = corners
  const at = (axis: 0 | 1) => {
    const north = nw[axis] + (ne[axis] - nw[axis]) * u
    const south = sw[axis] + (se[axis] - sw[axis]) * u
    return Math.round((north + (south - north) * v) * 1e7) / 1e7
  }
  return [at(0), at(1)]
}

/** The index of the position of the grid cell at ``(lng, lat)``, or ``null``. */
export function nearestSight(result: SightResult, lng: number, lat: number): number | null {
  // Just over half the diagonal of a cell.
  let best = result.meta.settings.grid_step_m * 0.75
  let nearest: number | null = null
  result.cells.forEach((cell, i) => {
    const away = distanceM(cellCentre(result.meta.grid, cell), [lng, lat])
    if (away <= best) [best, nearest] = [away, i]
  })
  return nearest
}

export function sightCounts(result: SightResult): number[] {
  const counts = [0, 0, 0, 0]
  for (const state of result.states) counts[state]++
  return counts
}

export function sightText(state: number, missed: number | null): string {
  const by = `the line is missed by ${Math.max(1, Math.round(missed ?? 0))} m.`
  if (state === 0) return 'The target is visible from here.'
  if (state === 1) return `Barely visible: ${by}`
  if (state === 2) return `Hidden: ${by}`
  return 'Not enough data.'
}
