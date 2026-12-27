import { useEffect } from 'react'
import type maplibregl from 'maplibre-gl'
import { useMapStore } from '../../store/useMapStore'
import { LAYERS, setArea } from './layers'

/** Map clicks: an area corner in area mode, the observer in point mode. */
export function useAreaDrawing(map: maplibregl.Map | null) {
  const searchPolygon = useMapStore((s) => s.searchPolygon)
  const draftVertices = useMapStore((s) => s.draftVertices)

  useEffect(() => {
    if (!map) return
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const state = useMapStore.getState()
      // Without a mouse, a tap on a result only shows its information.
      if (window.matchMedia('(hover: none)').matches) {
        const layers = Object.values(LAYERS)
        if (map.queryRenderedFeatures(e.point, { layers }).length) return
      }
      if (state.searchMode === 'area') state.addDraftVertex([e.lngLat.lng, e.lngLat.lat])
      else state.placeObserver(e.lngLat.lng, e.lngLat.lat)
    }
    map.on('click', onClick)
    return () => void map.off('click', onClick)
  }, [map])

  useEffect(() => {
    if (map) setArea(map, searchPolygon, draftVertices)
  }, [map, searchPolygon, draftVertices])
}
