import { describe, expect, it } from 'vitest'
import { BORDERS, heatmapPixels, PALETTES, stepOf, valueRange } from './heatmap'

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** sRGB as a person with red-green blindness sees it (Machado et al. 2009, full severity). */
const BLINDNESS = {
  protanopia: [[0.152, 1.053, -0.205], [0.115, 0.786, 0.099], [-0.004, -0.048, 1.052]],
  deuteranopia: [[0.367, 0.861, -0.228], [0.28, 0.673, 0.047], [-0.012, 0.043, 0.969]],
}

/** CIELAB of a colour, after the blindness. */
function lab(hex: string, matrix: number[][]): number[] {
  const linear = rgb(hex).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const [r, g, b] = matrix.map((row) =>
    Math.min(1, Math.max(0, row[0] * linear[0] + row[1] * linear[1] + row[2] * linear[2])),
  )
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116)
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505)
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b)
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

describe('colours', () => {
  it('has seven steps, with 30 and 70% as borders', () => {
    expect(BORDERS).toEqual([0, 0.15, 0.3, 0.5, 0.7, 0.85, 0.95])
    expect([0, 0.149, 0.15, 0.3, 0.69, 0.7, 0.95, 1].map((v) => stepOf(v))).toEqual(
      [0, 0, 1, 2, 3, 4, 6, 6],
    )
    for (const palette of Object.values(PALETTES)) expect(palette).toHaveLength(7)
  })

  it.each(Object.entries(BLINDNESS))(
    'keeps neighbouring steps apart with %s',
    (_, matrix) => {
      const colours = PALETTES.safe.map((hex) => lab(hex, matrix))
      for (let i = 1; i < colours.length; i++) {
        expect(Math.hypot(...colours[i].map((v, k) => v - colours[i - 1][k]))).toBeGreaterThan(10)
      }
    },
  )

  it('stretches from the worst to the best value when comparing', () => {
    const values = Float64Array.from([0.1, NaN, 0.2, 0.3])
    const range = valueRange(values)!
    expect(range).toEqual([0.1, 0.3])
    expect(stepOf(0.1, range)).toBe(0)
    expect(stepOf(0.3, range)).toBe(6)
    // Without any difference the real value decides.
    expect(stepOf(0.8, [0.8, 0.8])).toBe(4)
    expect(valueRange(Float64Array.from([NaN]))).toBeNull()
  })
})

describe('heatmap image', () => {
  // A grid that is turned against north: columns go east-north-east.
  const grid = {
    step_m: 50, cols: 4, rows: 3,
    corners: [[12.6, 47.9], [12.64, 47.91], [12.65, 47.88], [12.61, 47.87]] as [number, number][],
  }
  /** Where MapLibre draws a point of the image: between its four corners. */
  const at = (u: number, v: number) =>
    [0, 1].map((k) => {
      const [nw, ne, se, sw] = grid.corners.map((c) => c[k])
      return nw * (1 - u) * (1 - v) + ne * u * (1 - v) + se * u * v + sw * (1 - u) * v
    })

  it('puts a pixel at the position of its feature', () => {
    const cells = [6] // row 1, column 2
    const image = heatmapPixels(grid, cells, Float64Array.of(1), { palette: PALETTES.standard })
    const lit: number[][] = []
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        if (image.data[4 * (y * image.width + x) + 3]) lit.push([x, y])
      }
    }
    const scale = image.width / grid.cols
    expect(lit).toHaveLength(scale * scale)
    const centre = [0, 1].map((k) => lit.reduce((sum, p) => sum + p[k] + 0.5, 0) / lit.length)
    const position = at((2 + 0.5) / 4, (1 + 0.5) / 3)
    const drawn = at(centre[0] / image.width, centre[1] / image.height)
    expect(drawn[0]).toBeCloseTo(position[0], 9)
    expect(drawn[1]).toBeCloseTo(position[1], 9)
  })

  it('colours, hatches grey and leaves hidden or empty cells transparent', () => {
    const image = heatmapPixels(grid, [0, 1, 2], Float64Array.of(1, NaN, 0), {
      palette: PALETTES.standard,
      hidden: (i) => i === 2,
    })
    const scale = image.width / grid.cols
    const pixel = (x: number, y: number) => [...image.data.slice(4 * (y * image.width + x)).slice(0, 4)]
    expect(pixel(0, 0)).toEqual([...rgb(PALETTES.standard[6]), 255])
    const greys = new Set(
      Array.from({ length: scale }, (_, x) => pixel(scale + x, 0).join()),
    )
    expect(greys.size).toBe(2) // hatched
    expect(pixel(2 * scale, 0)[3]).toBe(0)
    expect(pixel(3 * scale, 0)[3]).toBe(0)
  })

  it('stays within the size a graphics card takes', () => {
    const wide = { ...grid, cols: 3000, rows: 2 }
    expect(heatmapPixels(wide, [], new Float64Array(), { palette: PALETTES.standard }).width).toBe(3000)
  })
})
