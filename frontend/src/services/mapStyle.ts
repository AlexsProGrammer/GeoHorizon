import type { StyleSpecification, VectorSourceSpecification } from 'maplibre-gl'

/** The base map style, with the tiles served from the address of the page. */
export async function loadMapStyle(origin: string = location.origin): Promise<StyleSpecification> {
  const response = await fetch('/style.json')
  if (!response.ok) throw new Error(`Could not load the map style: ${response.status}`)
  const style = (await response.json()) as StyleSpecification
  ;(style.sources.basemap as VectorSourceSpecification).url =
    `pmtiles://${origin}/tiles/basemap.pmtiles`
  return style
}

export interface NightPaint {
  layer: string
  property: string
  day: unknown
  night: unknown
}

/** Same hue, a little greyer, at the given lightness. */
function shade(hex: string, lightness: (day: number) => number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const day = (max + min) / 2
  const night = lightness(day)
  // How much colour is left, relative to what each lightness allows.
  const saturation = max === min ? 0 : (0.6 * (max - min)) / (1 - Math.abs(2 * day - 1))
  const spread = saturation * (1 - Math.abs(2 * night - 1))
  return '#' + [r, g, b].map((channel) => {
    const at = max === min ? 0.5 : (channel - min) / (max - min)
    return Math.round((night - spread / 2 + at * spread) * 255).toString(16).padStart(2, '0')
  }).join('')
}

function recolour(value: unknown, lightness: (day: number) => number): unknown {
  if (typeof value === 'string') {
    return /^#[0-9a-f]{6}$/i.test(value) ? shade(value, lightness) : value
  }
  return Array.isArray(value) ? value.map((v) => recolour(v, lightness)) : value
}

/** The night colours of the map, made from the day style so that both stay in step. */
export function nightPaints(style: StyleSpecification): NightPaint[] {
  return style.layers.flatMap((layer) =>
    Object.entries((layer.paint ?? {}) as Record<string, unknown>)
      .filter(([property]) => property.endsWith('-color'))
      .map(([property, day]) => {
        const lightness =
          property === 'text-color' ? () => 0.96 // names stay easy to read
          : property === 'text-halo-color' ? () => 0.04
          : layer.type === 'line' ? () => 0.35
          : (l: number) => 0.07 + (1 - l) * 0.55
        return { layer: layer.id, property, day, night: recolour(day, lightness) }
      }))
}
