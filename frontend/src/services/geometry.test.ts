import type { LineString } from 'geojson'
import { describe, expect, it } from 'vitest'
import type { AzimuthStatus, HorizonEntry } from './api'
import {
  bearingDeg,
  buildArcSegment,
  buildHorizonArcs,
  nearestHorizonEntry,
  pointInCoverage,
  polygonCentre,
} from './geometry'

const HERE: [number, number] = [12.65, 47.85]

/** Degrees turned around the centre while following the line. */
function sweep(line: LineString): number {
  const bearings = line.coordinates.map((c) => bearingDeg(HERE, c as [number, number]))
  return bearings.slice(1).reduce((sum, b, i) => sum + ((b - bearings[i] + 540) % 360) - 180, 0)
}

function horizon(
  from: number,
  count: number,
  step: number,
  status: (i: number) => AzimuthStatus = () => 'open',
): HorizonEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    azimuth: (from + i * step + 360) % 360,
    angle_deg: 0,
    blocker_km: 1,
    kind: 1,
    farthest_km: 1,
    visible_km2: 0,
    checked_km: 100,
    status: status(i),
  }))
}

describe('arcs', () => {
  it('goes the short way across north', () => {
    expect(sweep(buildArcSegment(...HERE, 10, 359.5, 0.5).geometry)).toBeCloseTo(1, 3)
  })

  it('draws a north-facing 40° view without wrapping', () => {
    const arcs = buildHorizonArcs(...HERE, 10, horizon(340, 81, 0.5))
    expect(arcs.features).toHaveLength(1)
    expect(sweep(arcs.features[0].geometry)).toBeCloseTo(40.5, 2)
  })

  it('keeps every arc as long as its angle, also in a full circle', () => {
    const entries = horizon(0, 720, 0.5, (i) => (i % 100 < 50 ? 'open' : 'blocked'))
    const arcs = buildHorizonArcs(...HERE, 10, entries).features
    for (const arc of arcs) {
      const { from, to } = arc.properties
      expect(sweep(arc.geometry)).toBeCloseTo(to - from, 2)
    }
    expect(arcs.reduce((sum, a) => sum + sweep(a.geometry), 0)).toBeCloseTo(360, 1)
  })

  it('draws a uniform full circle as one arc of 360°', () => {
    const arcs = buildHorizonArcs(...HERE, 10, horizon(0, 720, 0.5)).features
    expect(arcs).toHaveLength(1)
    expect(sweep(arcs[0].geometry)).toBeCloseTo(360, 1)
  })

  it('merges only neighbours with the same status', () => {
    const entries = horizon(358, 9, 0.5, (i) => (i >= 3 && i < 6 ? 'blocked' : 'open'))
    const arcs = buildHorizonArcs(...HERE, 10, entries).features
    expect(arcs.map((a) => a.properties.status)).toEqual(['open', 'blocked', 'open'])
  })

  it('finds the direction under the cursor across north', () => {
    const entries = horizon(358, 9, 0.5)
    expect(nearestHorizonEntry(entries, 0.1)?.azimuth).toBe(0)
    expect(nearestHorizonEntry(entries, 359.9)?.azimuth).toBe(0)
  })
})

describe('areas', () => {
  const square = (min: number, max: number) => [
    [min, min],
    [max, min],
    [max, max],
    [min, max],
    [min, min],
  ]
  const coverage = { type: 'Polygon' as const, coordinates: [square(0, 10), square(4, 6)] }

  it('knows what is inside the coverage', () => {
    expect(pointInCoverage(2, 2, coverage)).toBe(true)
    expect(pointInCoverage(5, 5, coverage)).toBe(false)
    expect(pointInCoverage(11, 5, coverage)).toBe(false)
  })

  it('centres a polygon by its area', () => {
    const [lng, lat] = polygonCentre([
      [12, 47],
      [12.001, 47],
      [12.001, 47.001],
      [12, 47.001],
    ])!
    expect(lng).toBeCloseTo(12.0005, 8)
    expect(lat).toBeCloseTo(47.0005, 8)
  })
})
