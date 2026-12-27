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
