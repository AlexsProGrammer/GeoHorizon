import { describe, expect, it } from 'vitest'
import type { Peak } from './api'
import { peakText, placeLabels } from './peaks'

const peak = (name: string, azimuth: number, extra: Partial<Peak> = {}): Peak => ({
  name, azimuth, height_m: 1674, lng: 12.5, lat: 47.8, distance_km: 23.4, angle_deg: 2,
  visible: true, ...extra,
})

const chart = { x: (azimuth: number) => (azimuth > 300 ? null : azimuth), width: 400 }

describe('peak names in the chart', () => {
  it('keeps the more important one where two would overlap', () => {
    const placed = placeLabels(
      [peak('Hochfelln', 100), peak('Hochgern', 102), peak('Staufen', 104), peak('Far', 200)],
      chart,
    )

    expect(placed.map((l) => [l.peak.name, l.row])).toEqual(
      [['Hochfelln', 0], ['Hochgern', 1], ['Far', 0]])
  })

  it('leaves out what is hidden, unknown or outside the chart', () => {
    const placed = placeLabels(
      [peak('a', 100, { visible: false }), peak('b', 150, { visible: null }), peak('c', 320)],
      chart,
    )

    expect(placed).toEqual([])
  })

  it('keeps a name at the edge inside the chart', () => {
    const [left, right] = placeLabels([peak('Hochfelln', 1), peak('Hochgern', 299)],
      { x: (a) => a, width: 300 })

    expect([left.anchor, right.anchor]).toEqual(['start', 'end'])
  })

  it('names height, distance and direction', () => {
    expect(peakText(peak('Hochfelln', 180.4))).toBe('Hochfelln (1674 m, 23 km, 180°)')
    expect(peakText(peak('Hill', 359.8, { distance_km: 4.2 }))).toBe('Hill (1674 m, 4.2 km, 0°)')
  })
})
