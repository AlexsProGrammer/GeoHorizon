import { describe, expect, it } from 'vitest'
import type { SightResult } from './api'
import { cellCentre, nearestSight, sightCounts, sightPixels, sightText } from './sight'

const result: SightResult = {
  type: 'Sight',
  target: { lng: 12.6, lat: 47.9, ground_m: 900, height_m: 0 },
  cells: [0, 1, 2, 3],
  states: [0, 1, 2, 3],
  missed_m: [0, 1.5, 80, null],
  meta: {
    settings: { grid_step_m: 100 } as SightResult['meta']['settings'],
    count: 4, skipped: {}, warnings: [],
    grid: {
      step_m: 100, cols: 2, rows: 2,
      corners: [[12.0, 48.0], [12.002, 48.0], [12.002, 47.998], [12.0, 47.998]],
    },
  },
}

describe('from where the target can be seen', () => {
  it('colours each position, and hatches the unknown ones', () => {
    const image = sightPixels(result, false)
    const colour = (cell: number) => {
      const x = (cell % 2) * (image.width / 2)
      const y = Math.floor(cell / 2) * (image.height / 2)
      return [...image.data.slice(4 * (y * image.width + x), 4 * (y * image.width + x) + 3)]
    }

    expect(colour(0)).toEqual([34, 197, 94])
    expect(colour(1)).toEqual([234, 179, 8])
    expect(colour(2)).toEqual([127, 29, 29])
    expect(colour(3)).toEqual([156, 163, 175])
  })

  it('finds the position under the pointer', () => {
    const [lng, lat] = cellCentre(result.meta.grid, 3)

    expect([lng, lat]).toEqual([12.0015, 47.9985])
    expect(nearestSight(result, lng, lat)).toBe(3)
    expect(nearestSight(result, 13, 48)).toBeNull()
  })

  it('says it in words', () => {
    expect(sightCounts(result)).toEqual([1, 1, 1, 1])
    expect(sightText(0, 0)).toBe('The target is visible from here.')
    expect(sightText(1, 1.5)).toBe('Barely visible: the line is missed by 2 m.')
    expect(sightText(2, 80)).toBe('Hidden: the line is missed by 80 m.')
    expect(sightText(3, null)).toBe('Not enough data.')
  })
})
