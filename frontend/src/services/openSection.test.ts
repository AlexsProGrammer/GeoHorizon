import { describe, expect, it } from 'vitest'
import { coneFor, widestOpenSection } from './openSection'
import { viewRays } from './skyline'

const skyline = (...open: [number, number][]) => {
  const angle = new Int16Array(180).fill(900)
  for (const [from, to] of open) angle.fill(0, from, to)
  return angle
}

describe('widest open section', () => {
  it('runs across north', () => {
    expect(widestOpenSection(skyline([0, 5], [170, 180], [50, 60]), 0, 2)).toEqual({
      from: 340, to: 8, width: 30, middle: 354,
    })
  })

  it('is the whole circle when everything is open', () => {
    expect(widestOpenSection(skyline([0, 180]), 0, 2)).toMatchObject({ width: 360 })
  })

  it('is missing when nothing is open', () => {
    expect(widestOpenSection(skyline(), 0, 2)).toBeNull()
  })

  it('takes the first of two equal ones, from north', () => {
    expect(widestOpenSection(skyline([20, 30], [90, 100]), 0, 2)).toMatchObject({ from: 40 })
  })

  it('does not count unknown directions, and reads the right position', () => {
    const angle = new Int16Array(360).fill(0)
    angle.fill(20_000, 180, 270)
    expect(widestOpenSection(angle, 1, 2)).toMatchObject({ from: 180, width: 180 })
  })

  it('turns the cone to exactly this section, at most 180° wide', () => {
    const section = widestOpenSection(skyline([10, 31]), 0, 2)!
    const cone = coneFor(section)
    expect(cone).toEqual({ azimuth: 40, fov: 40 })
    const rays = viewRays(cone)
    expect([rays[0], rays[rays.length - 1]]).toEqual([10, 30])
    expect(coneFor({ from: 0, to: 358, width: 360, middle: 0 }).fov).toBe(180)
    expect(coneFor({ from: 0, to: 0, width: 2, middle: 0 }).fov).toBe(10)
  })
})
