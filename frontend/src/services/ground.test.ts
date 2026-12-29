import { describe, expect, it } from 'vitest'
import {
  classAt, classesFromRgba, groundPixels, groundTooltip, GROUND, type Ground,
} from './ground'

const ALL = { green: true, yellow: true, red: true, grey: true }

/** A square around 12.6 / 47.9 of 4 × 4 pixels, one class per row. */
const ground: Ground = {
  size: 4,
  corners: [[12.5, 48], [12.7, 48], [12.7, 47.8], [12.5, 47.8]],
  classes: Uint8Array.from([1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 4, 4, 5, 5, 0, 0]),
}

describe('the image of the visible ground', () => {
  it('reads the class from the colour of the server', () => {
    const rgba = Uint8ClampedArray.from([
      0, 0, 0, 0, 34, 197, 94, 255, 134, 239, 172, 255, 159, 90, 90, 255,
    ])
    expect([...classesFromRgba(rgba)]).toEqual([0, GROUND.visible, GROUND.treetop, GROUND.hidden])
  })

  it('finds the class at a position', () => {
    expect(classAt(ground, 12.51, 47.99)).toBe(GROUND.visible)
    expect(classAt(ground, 12.69, 47.86)).toBe(GROUND.hidden)
    expect(classAt(ground, 12.69, 47.81)).toBe(GROUND.outside)
    expect(classAt(ground, 12.71, 47.9)).toBe(GROUND.outside)
  })

  it('draws hidden ground faintly and hatches treetops', () => {
    const pixels = groundPixels(ground, ALL)
    const alpha = (i: number) => pixels[4 * i + 3]
    expect(alpha(0)).toBeGreaterThan(alpha(10)) // visible over hidden
    expect(alpha(14)).toBe(0)
    const treetops = new Set([4, 5, 6, 7].map((i) => pixels.slice(4 * i, 4 * i + 3).join()))
    expect(treetops.size).toBe(2)
  })

  it('leaves out what the legend hides; treetops count as visible', () => {
    const pixels = groundPixels(ground, { ...ALL, green: false })
    expect([0, 4, 10].map((i) => pixels[4 * i + 3] > 0)).toEqual([false, false, true])
  })

  it('says what is at a position', () => {
    expect(groundTooltip(ground, [12.6, 47.9], 10, 12.5005, 47.9)).toBeNull() // beyond 10 m
    expect(groundTooltip(ground, [12.6, 47.9], 20_000, 12.51, 47.9)).toEqual([
      'Barely visible', expect.stringMatching(/^6\.\d km, 270°$/),
    ])
  })
})
