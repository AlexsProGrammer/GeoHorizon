import { describe, expect, it } from 'vitest'
import { declinationAt } from './declination'
import { headingOf, phoneFeatures, smoothHeading, toTrueNorth } from './phone'

describe('outdoor controls', () => {
  const phone = {
    isSecureContext: true, coarse: true,
    geolocation: true, orientation: true,
  }

  it('are hidden without HTTPS', () => {
    expect(phoneFeatures(phone)).toEqual({ location: true, compass: true })
    expect(phoneFeatures({ ...phone, isSecureContext: false }))
      .toEqual({ location: false, compass: false })
  })

  it('has no compass on a computer with a mouse', () => {
    expect(phoneFeatures({ ...phone, coarse: false })).toEqual({ location: true, compass: false })
  })
})

describe('where the phone points', () => {
  const flat = { beta: 0, gamma: 0 }
  const upright = { beta: 90, gamma: 0 }

  it('reads the top edge of a flat phone, also in landscape', () => {
    expect(headingOf({ alpha: 90, ...flat, absolute: true }, 0)?.magnetic).toBe(270)
    expect(headingOf({ alpha: 90, ...flat, absolute: true }, 90)?.magnetic).toBe(0)
  })

  it('reads where the back looks when the phone is held up', () => {
    expect(headingOf({ alpha: 0, ...upright, absolute: true }, 0)?.magnetic).toBeCloseTo(0)
    expect(headingOf({ alpha: 90, ...upright, absolute: true }, 0)?.magnetic).toBeCloseTo(270)
  })

  it('takes the compass of iOS, and knows when it is not reliable', () => {
    const ios = { alpha: 12, ...flat, absolute: false, webkitCompassHeading: 100 }

    expect(headingOf({ ...ios, webkitCompassAccuracy: 10 }, 0))
      .toEqual({ magnetic: 100, reliable: true })
    expect(headingOf({ ...ios, webkitCompassAccuracy: -1 }, 0)?.reliable).toBe(false)
    expect(headingOf({ ...ios, webkitCompassAccuracy: 40 }, 0)?.reliable).toBe(false)
  })

  it('ignores a direction that is not measured against north', () => {
    expect(headingOf({ alpha: 12, ...flat, absolute: false }, 0)).toBeNull()
    expect(headingOf({ alpha: null, beta: null, gamma: null, absolute: true }, 0)).toBeNull()
  })

  it('does not jump when it crosses north', () => {
    expect(smoothHeading(359, 7)).toBeCloseTo(1)
    expect(smoothHeading(1, 357)).toBeCloseTo(0)
    expect(smoothHeading(null, 42)).toBe(42)
  })

  it('converts magnetic to true north, checked for the Chiemgau', async () => {
    // About 4.6° east at the end of 2026 (World Magnetic Model 2025).
    const east = await declinationAt(47.96, 12.6, new Date('2026-12-29'))

    expect(east).toBeGreaterThan(4.3)
    expect(east).toBeLessThan(4.9)
    expect(toTrueNorth(358, east)).toBeCloseTo((358 + east) % 360)
  })
})
