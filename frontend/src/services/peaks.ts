/** Names of the peaks that can be seen. */

import type { Peak, PointView } from './api'

export const visiblePeaks = (result: PointView) =>
  (result.peaks ?? []).filter((p) => p.visible === true)

export function peakText({ name, height_m, distance_km, azimuth }: Peak): string {
  const distance = distance_km < 10 ? distance_km.toFixed(1) : String(Math.round(distance_km))
  return `${name} (${height_m} m, ${distance} km, ${Math.round(azimuth) % 360}°)`
}

export const LABEL_ROWS = 2
const CHAR_PX = 5.6 // of the 10 px text
const GAP_PX = 6

export interface PeakLabel {
  peak: Peak
  x: number
  row: number
  anchor: 'start' | 'middle' | 'end'
}

/**
 * Where the names go above the chart. The peaks come most important first; one that
 * overlaps in every row is left out.
 */
export function placeLabels(
  peaks: Peak[], chart: { x: (azimuth: number) => number | null; width: number },
): PeakLabel[] {
  const taken: [number, number][][] = Array.from({ length: LABEL_ROWS }, () => [])
  const placed: PeakLabel[] = []
  for (const peak of peaks) {
    const x = peak.visible ? chart.x(peak.azimuth) : null
    if (x === null) continue
    const width = peak.name.length * CHAR_PX
    const anchor = x - width / 2 < 0 ? 'start' : x + width / 2 > chart.width ? 'end' : 'middle'
    const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2
    const row = taken.findIndex((spans) =>
      spans.every(([a, b]) => left + width + GAP_PX <= a || left >= b + GAP_PX))
    if (row < 0) continue
    taken[row].push([left, left + width])
    placed.push({ peak, x, row, anchor })
  }
  return placed
}
