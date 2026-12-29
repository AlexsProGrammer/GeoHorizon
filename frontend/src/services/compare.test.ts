import { describe, expect, it } from 'vitest'
import type { HorizonEntry } from './api'
import { compareModel, compareRows, linePaths, type Compared } from './compare'

const horizon = (angle: (azimuth: number) => number | null, unknownFrom = 360): HorizonEntry[] =>
  Array.from({ length: 720 }, (_, i) => {
    const azimuth = i / 2
    return {
      azimuth, angle_deg: angle(azimuth), blocker_km: 1, checked_km: 100,
      status: azimuth >= unknownFrom ? 'unknown' : 'open', kind: 1, farthest_km: 1,
      visible_km2: 0,
    }
  })

describe('the chart of compared skylines', () => {
  const skylines = [
    horizon(() => 1),
    horizon((a) => (a < 180 ? 8 : -2)),
    horizon((a) => (a >= 90 && a < 100 ? null : 3), 270),
  ]

  it('spans all of them', () => {
    expect(compareModel(skylines, 2)).toEqual({ yMin: -3, yMax: 10 })
    expect(compareModel([horizon(() => null)], 2)).toEqual({ yMin: -1, yMax: 4 })
  })

  it('draws unknown parts apart, and nothing without data', () => {
    const [x, y] = [(a: number) => a, (v: number) => -v]

    const known = linePaths(skylines[0], x, y)
    const partly = linePaths(skylines[2], x, y)

    expect(known.known.match(/M/g)).toHaveLength(1)
    expect(known.unknown).toBe('')
    // Interrupted where there is no data at all.
    expect(partly.known.match(/M/g)).toHaveLength(2)
    expect(partly.known).not.toContain('300 -3')
    expect(partly.unknown).toContain('300 -3')
    expect(`${partly.known}${partly.unknown}`).not.toMatch(/[ML]95 /)
  })
})

const spot = (extra: Partial<Compared>): Compared => ({
  openShare: 0.5, highestDeg: 3, visibleKm2: 2, farthestKm: 5, sunset: null, sunsetText: '–',
  pathM: null, ...extra,
})

describe('the table of compared spots', () => {
  it('marks the best value of each row', () => {
    const rows = compareRows([
      spot({ openShare: 0.9, highestDeg: 1, sunset: 1000, pathM: 40 }),
      spot({ openShare: 0.9, highestDeg: 5, visibleKm2: 8, sunset: 2000, pathM: 10 }),
      spot({ openShare: null, farthestKm: 30 }),
    ])
    const best = Object.fromEntries(rows.map((row) => [row.label, row.best]))

    expect(best).toEqual({
      'Open share': [0, 1],
      'Highest obstacle': [0],
      'Visible ground': [1],
      'Farthest point': [2],
      Sunset: [1],
      'Path distance': [1],
    })
    expect(rows[0].values).toEqual(['90%', '90%', '–'])
    expect(rows[5].values).toEqual(['40 m', '10 m', '–'])
  })

  it('marks nothing when there is nothing to choose', () => {
    expect(compareRows([spot({}), spot({})]).every((row) => row.best.length === 0)).toBe(true)
  })
})
