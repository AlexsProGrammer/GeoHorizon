import { describe, expect, it } from 'vitest'
import { circleAround, distanceM, selfIntersects } from './geometry'

describe('search area', () => {
  it('knows when its outline crosses itself', () => {
    const square: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]]
    expect(selfIntersects(square)).toBe(false)
    expect(selfIntersects([[0, 0], [1, 1], [1, 0], [0, 1]])).toBe(true)
    // While drawing, the outline is not closed yet.
    expect(selfIntersects([[0, 0], [2, 0], [2, 2], [1, -1]], false)).toBe(true)
    expect(selfIntersects([[0, 0], [2, 0], [2, 2]], false)).toBe(false)
  })

  it('can be a circle of 32 corners', () => {
    const corners = circleAround([12.6, 47.9], 5000)
    expect(corners).toHaveLength(32)
    for (const corner of corners) expect(distanceM(corner, [12.6, 47.9])).toBeCloseTo(5000, 0)
    expect(selfIntersects(corners)).toBe(false)
  })
})
