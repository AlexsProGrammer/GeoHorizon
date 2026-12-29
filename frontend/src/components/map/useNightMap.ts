/** The night colours of the map. */

import { useEffect } from 'react'
import type maplibregl from 'maplibre-gl'
import type { StyleSpecification } from 'maplibre-gl'
import { nightPaints, type NightPaint } from '../../services/mapStyle'
import { useMapStore } from '../../store/useMapStore'
import { setNightOverlays, setNow } from './layers'

// Both colours of the base map, made before the map is.
const paintsOf = new WeakMap<maplibregl.Map, NightPaint[]>()

/**
 * The style to create the map with, so that it never shows a bright map at night, and
 * what remembers its colours for that map.
 */
export function nightStart(style: StyleSpecification) {
  const paints = nightPaints(style)
  const night = useMapStore.getState().night !== 'off'
  const layers = style.layers.map((layer) => {
    const changed = night ? paints.filter((p) => p.layer === layer.id) : []
    return changed.length
      ? {
          ...layer,
          paint: { ...layer.paint, ...Object.fromEntries(changed.map((p) => [p.property, p.night])) },
        } as typeof layer
      : layer
  })
  return {
    style: { ...style, layers },
    remember: (map: maplibregl.Map) => void paintsOf.set(map, paints),
  }
}

/** After the hill shading, which it recolours. */
export function useNightMap(map: maplibregl.Map | null) {
  const night = useMapStore((s) => s.night !== 'off')
  const dataset = useMapStore((s) => s.dataset)
  const hillShading = useMapStore((s) => s.hillShading)

  useEffect(() => {
    if (!map) return
    for (const paint of paintsOf.get(map) ?? []) {
      setNow(map, paint.layer, paint.property, night ? paint.night : paint.day)
    }
    setNightOverlays(map, night)
    // The 3D terrain keeps a picture of the flat layers; this draws it again.
    const terrain = map.getTerrain()
    if (terrain) map.setTerrain(terrain)
  }, [map, night, dataset, hillShading])
}
