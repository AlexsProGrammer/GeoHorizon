import { describe, expect, it } from 'vitest'
import type { PointView } from './api'
import { DEFAULT_SETTINGS } from './defaults'
import { fieldCheckRow } from './fieldCheck'
import { treeHeightRange } from './spots'
import { warningText } from './warnings'

const properties = (score_range?: [number, number]) =>
  ({ score: 0.8, score_range }) as PointView['summary']

describe('certainty of a spot', () => {
  it('is silent when lower and higher trees give the same colour', () => {
    expect(treeHeightRange(properties([0.75, 0.9]))).toBeNull()
    expect(treeHeightRange(properties([1, 1]))).toBeNull()
    expect(treeHeightRange(properties())).toBeNull()
  })

  it('names the range when the colour depends on the tree height', () => {
    expect(treeHeightRange(properties([0.6, 0.9]))).toBe('60–90%')
    expect(treeHeightRange(properties([0, 1]))).toBe('0–100%')
  })
})

it('starts with trees of 25 m', () => expect(DEFAULT_SETTINGS.treeHeight).toBe(25))

describe('field check row', () => {
  const result = {
    type: 'PointView',
    observer: [12.65061, 47.84367],
    ground_m: 500,
    eye_m: 501.8,
    relief_m: 0,
    horizon: Array.from({ length: 720 }, (_, i) => ({
      azimuth: i / 2, angle_deg: -0.57, blocker_km: 1, checked_km: 18.3, status: 'open',
      kind: 1, farthest_km: 4.2, visible_km2: 0.01,
    })),
    meta: {
      settings: {
        dataset: 'dem.tif', azimuth: 270, fov: 40, target_altitude_deg: 2, horizon_km: 100,
        observer_height: 1.8, tree_height: 25, building_height: 15, radius_km: 10,
      },
      warnings: [{ code: 'NO_OBSTACLE_DATA', message: 'No buildings | forests.' }],
    },
  } as unknown as PointView

  it('is one row of the table in docs/field-check.md', () => {
    const row = fieldCheckRow(result, { azimuth: 270, fov: 40, target: 2 }, 'sky')

    expect(row).not.toContain('\n')
    // Eight columns, so a "|" inside a text must not add one.
    expect(row.split(/(?<!\\)\|/)).toHaveLength(10)
    expect(row).toContain('47.84367, 12.65061')
    expect(row).toContain('270° (40°)')
    expect(row).toContain('Score 100%, horizon at most -0.57°, checked 18.3 km')
    expect(row).toContain('Good place for a sunset, 100% open.')
    expect(row).toContain('trees 25 m')
    expect(row).toContain('No buildings \\| forests.')
  })
})

it('explains a surface model that looks wrong', () => {
  const text = warningText({
    code: 'SURFACE_HEIGHTS_SUSPECT', message: 'dom.tif lies 47 m above the ground.',
  })
  expect(text).toContain('47 m above the ground')
  expect(text).toContain('delete')
})
