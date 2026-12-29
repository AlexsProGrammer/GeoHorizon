/** The colours of the heatmap, and its image. */

import type { AreaResult } from './api'
import type { Goal } from './quality'
import {
  largestBlocked, rate, RAYS, sameView, viewRays, STEP_DEG, type Layers, type View,
} from './skyline'

/** Lower borders of the steps, so that 30 and 70% keep their meaning. */
export const BORDERS = [0, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95]

export const PALETTES = {
  standard: ['#7f0000', '#c8231c', '#f46d43', '#fee08b', '#a6d96a', '#39a849', '#00632e'],
  // Cividis: from dark blue to yellow, for colour-blind people.
  safe: ['#00224e', '#233e6c', '#575d6d', '#7d7c78', '#a59c74', '#d2c060', '#fee838'],
}
export type PaletteName = keyof typeof PALETTES

/** Red night mode shows greys as red: the steps differ in brightness only. */
export const NIGHT_STEPS = [
  '#242424', '#424242', '#5e5e5e', '#7c7c7c', '#a0a0a0', '#cacaca', '#ffffff',
]
/** And what has no data is hatched black, which is none of the steps. */
export const NIGHT_NO_DATA = [[0, 0, 0], [110, 110, 110]]

/** What the far view goal colours by. */
export type FarMeasure = 'distance' | 'area'

/** The worst and best value, or ``null`` without any. */
export function valueRange(values: Float64Array): [number, number] | null {
  let low = Infinity
  let high = -Infinity
  for (const value of values) {
    if (value < low) low = value
    if (value > high) high = value
  }
  return low <= high ? [low, high] : null
}

/** 0–6; with a ``range`` the steps are stretched over it. */
export function stepOf(value: number, range?: [number, number]): number {
  if (range && range[1] > range[0]) {
    const at = (value - range[0]) / (range[1] - range[0])
    return Math.min(BORDERS.length - 1, Math.max(0, Math.floor(at * BORDERS.length)))
  }
  let step = 0
  while (step + 1 < BORDERS.length && value >= BORDERS[step + 1]) step++
  return step
}

export interface HeatValues {
  values: Float64Array // 0–1, NaN without enough data
  /** The visible area that counts as 1, in km². */
  largestKm2: number | null
}

/**
 * One value per feature for ``view``; ``null`` while a layer for it is missing.
 * For the view the server was asked for, its own values are taken.
 */
export function heatValues(
  result: AreaResult, layers: Layers, view: View, goal: Goal, measure: FarMeasure,
): HeatValues | null {
  const { features, meta: { settings } } = result
  const asked = sameView(view, settings)
  const area = goal === 'far' && measure === 'area'
  const values = new Float64Array(features.length)

  if (asked && (!area || features.every((f) => f.properties.visible_km2 !== undefined))) {
    features.forEach(({ properties: p }, i) => {
      values[i] =
        goal === 'sky' ? (p.score ?? NaN)
        : p.ground_m === null ? NaN
        : area ? p.visible_km2! : Math.min(1, p.view_distance_km / settings.radius_km)
    })
  } else if (goal === 'sky') {
    if (!layers.angle) return null
    values.set(rate(layers.angle, features.length, view).score)
  } else {
    const layer = area ? layers.visible : layers.farthest
    if (!layer) return null
    const rays = viewRays(view)
    const n = rays.length
    // Visible ground is a sum over the width; the distance a mean in units of 10 m.
    const scale = area
      ? (0.001 * (n >= RAYS ? 360 : (n - 1) * STEP_DEG)) / STEP_DEG / n
      : 1 / (100 * n * settings.radius_km)
    features.forEach(({ properties }, i) => {
      let sum = 0
      for (let k = 0; k < n; k++) sum += layer[i * RAYS + rays[k]]
      values[i] =
        properties.ground_m === null ? NaN : area ? sum * scale : Math.min(1, sum * scale)
    })
  }

  if (!area) return { values, largestKm2: null }
  const largest = valueRange(values)?.[1] ?? 0
  return { values: values.map((v) => (largest ? v / largest : v)), largestKm2: largest }
}

/** Which positions the filters of the list leave out. */
export function filteredOut(
  result: AreaResult, layers: Layers, view: View,
  { minScore, maxBlockedDeg }: { minScore: number | null; maxBlockedDeg: number | null },
): ((index: number) => boolean) | null {
  if (minScore === null && maxBlockedDeg === null) return null
  const sky = minScore === null ? null : heatValues(result, layers, view, 'sky', 'distance')
  const asked = sameView(view, result.meta.settings)
  const rays = viewRays(view)
  return (i) => {
    if (sky && !(sky.values[i] >= minScore!)) return true
    if (maxBlockedDeg === null) return false
    const widest = asked || !layers.angle
      ? result.features[i].properties.largest_blocked_deg
      : largestBlocked(layers.angle, i, rays, view.target)
    return widest === null || widest > maxBlockedDeg
  }
}

const GREY = [[156, 163, 175], [107, 114, 128]]
const MAX_SIDE = 4096

export interface Pixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

/**
 * The grid as an image, north up, with a square of pixels per position.
 * ``cells[i]`` is the cell of ``values[i]``. Cells without a position and
 * hidden ones are transparent, those without enough data are hatched grey.
 */
export function heatmapPixels(
  grid: { cols: number; rows: number },
  cells: ArrayLike<number>,
  values: Float64Array,
  options: {
    palette: string[]
    range?: [number, number]
    hidden?: (index: number) => boolean
    noData?: number[][]
  },
): Pixels {
  // Some pixels per position, so that there is room for the hatching.
  const scale = Math.max(1, Math.min(4, Math.floor(MAX_SIDE / Math.max(grid.cols, grid.rows))))
  const width = grid.cols * scale
  const height = grid.rows * scale
  const data = new Uint8ClampedArray(width * height * 4)
  const grey = options.noData ?? GREY
  const colours = options.palette.map((hex) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
  for (let i = 0; i < cells.length; i++) {
    if (options.hidden?.(i)) continue
    const left = (cells[i] % grid.cols) * scale
    const top = Math.floor(cells[i] / grid.cols) * scale
    const value = values[i]
    const colour = Number.isNaN(value) ? null : colours[stepOf(value, options.range)]
    for (let y = top; y < top + scale; y++) {
      for (let x = left; x < left + scale; x++) {
        const rgb = colour ?? grey[(x + y) % scale < scale / 2 ? 0 : 1]
        const at = 4 * (y * width + x)
        data[at] = rgb[0]
        data[at + 1] = rgb[1]
        data[at + 2] = rgb[2]
        data[at + 3] = 255
      }
    }
  }
  return { width, height, data }
}
