/** The image of the visible ground of a point result: one class per pixel. */

import type { GroundMeta } from './api'
import { bearingDeg, distanceM } from './geometry'
import { QUALITY, type QualityKey, type QualityVisibility } from './quality'

/** As in ``ground_image.py``. */
export const GROUND = { outside: 0, visible: 1, treetop: 2, barely: 3, hidden: 4, noData: 5 }

/** The colour of each class in the image of the server. */
const SERVER_COLOURS = [[34, 197, 94], [134, 239, 172], [234, 179, 8], [159, 90, 90], [156, 163, 175]]

export interface GroundStyle {
  label: string
  colour: string
  alpha: number // hidden ground stays faint, so that the map can be read
  quality: QualityKey // the legend entry that shows and hides it
}

export const GROUND_STYLES: Record<number, GroundStyle> = {
  [GROUND.visible]: { label: 'Visible', colour: QUALITY.green.color, alpha: 190, quality: 'green' },
  [GROUND.treetop]: {
    label: 'You see the treetops or roof, not the ground', colour: '#86efac', alpha: 190,
    quality: 'green',
  },
  [GROUND.barely]: { label: 'Barely visible', colour: QUALITY.yellow.color, alpha: 180, quality: 'yellow' },
  [GROUND.hidden]: { label: 'Hidden', colour: '#9f5a5a', alpha: 75, quality: 'red' },
  [GROUND.noData]: { label: 'Not enough data', colour: QUALITY.grey.color, alpha: 140, quality: 'grey' },
}
/** The lines across treetops. */
export const TREETOP_PATTERN = '#15803d'

export interface Ground {
  size: number // pixels per side
  corners: GroundMeta['corners']
  classes: Uint8Array // ``size`` × ``size``, row 0 in the north
}

export function classesFromRgba(rgba: Uint8ClampedArray): Uint8Array {
  const byColour = new Map(SERVER_COLOURS.map(([r, g, b], i) => [(r << 16) | (g << 8) | b, i + 1]))
  return Uint8Array.from({ length: rgba.length / 4 }, (_, i) =>
    rgba[4 * i + 3]
      ? (byColour.get((rgba[4 * i] << 16) | (rgba[4 * i + 1] << 8) | rgba[4 * i + 2]) ?? 0)
      : GROUND.outside)
}

/** Decodes the PNG. Without colour conversion, so that the colours stay exact. */
export async function decodeGround(png: ArrayBuffer, meta: GroundMeta): Promise<Ground> {
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }), {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
  })
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(bitmap, 0, 0)
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  return { size: canvas.width, corners: meta.corners, classes: classesFromRgba(data) }
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))

/** RGBA pixels as the map shows them. */
export function groundPixels(
  { size, classes }: Ground, visibility: QualityVisibility,
): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(classes.length * 4)
  const colours = Object.fromEntries(Object.entries(GROUND_STYLES).map(([key, style]) => [
    key, visibility[style.quality] ? [...rgb(style.colour), style.alpha] : null,
  ]))
  const stripe = [...rgb(TREETOP_PATTERN), GROUND_STYLES[GROUND.treetop].alpha]
  classes.forEach((what, i) => {
    const colour = colours[what]
    if (!colour) return
    const striped = what === GROUND.treetop && ((i % size) + Math.floor(i / size)) % 4 === 0
    pixels.set(striped ? stripe : colour, 4 * i)
  })
  return pixels
}

/** The image is placed by its corners; over a few km that is a parallelogram. */
export function classAt({ size, corners, classes }: Ground, lng: number, lat: number): number {
  const [nw, ne, , sw] = corners
  const [ax, ay] = [ne[0] - nw[0], ne[1] - nw[1]]
  const [bx, by] = [sw[0] - nw[0], sw[1] - nw[1]]
  const [px, py] = [lng - nw[0], lat - nw[1]]
  const det = ax * by - ay * bx
  const col = Math.floor(((px * by - py * bx) / det) * size)
  const row = Math.floor(((ax * py - ay * px) / det) * size)
  return col >= 0 && row >= 0 && col < size && row < size
    ? classes[row * size + col]
    : GROUND.outside
}

/** The lines of the tooltip, or ``null`` outside the radius. */
export function groundTooltip(
  ground: Ground, observer: [number, number], radiusM: number, lng: number, lat: number,
): string[] | null {
  const what = classAt(ground, lng, lat)
  const metres = distanceM(observer, [lng, lat])
  if (what === GROUND.outside || metres > radiusM) return null
  const distance = metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1)} km`
  return [
    GROUND_STYLES[what].label,
    `${distance}, ${Math.round(bearingDeg(observer, [lng, lat])) % 360}°`,
  ]
}
