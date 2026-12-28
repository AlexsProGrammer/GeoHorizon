import { useEffect } from 'react'
import type maplibregl from 'maplibre-gl'
import { useMapStore } from '../../store/useMapStore'
import { LAYERS, setArea } from './layers'

const LONG_PRESS_MS = 500
const SLIP_PX = 10 // a finger that moves this far is dragging the map

/** Map clicks: an area corner in area mode, the observer in point mode. */
export function useAreaDrawing(map: maplibregl.Map | null) {
  const searchPolygon = useMapStore((s) => s.searchPolygon)
  const draftVertices = useMapStore((s) => s.draftVertices)

  useEffect(() => {
    if (!map) return
    const place = ({ lng, lat }: maplibregl.LngLat) => {
      const state = useMapStore.getState()
      if (state.searchMode === 'area') state.addDraftVertex([lng, lat])
      else state.placeObserver(lng, lat)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let start = { x: 0, y: 0 }
    let pressed = false // the click that may follow a long press is not another one

    const onClick = (e: maplibregl.MapMouseEvent) => {
      if (pressed) return
      // Without a mouse, a tap on a result only shows its information.
      if (window.matchMedia('(hover: none)').matches) {
        const layers = Object.values(LAYERS)
        if (map.queryRenderedFeatures(e.point, { layers }).length) return
      }
      place(e.lngLat)
    }
    // A long press sets a position anywhere, also on top of a result.
    const onTouchStart = (e: maplibregl.MapTouchEvent) => {
      clearTimeout(timer)
      pressed = false
      if (e.points.length !== 1) return
      start = e.point
      timer = setTimeout(() => {
        pressed = true
        place(e.lngLat)
      }, LONG_PRESS_MS)
    }
    const onTouchMove = (e: maplibregl.MapTouchEvent) => {
      if (Math.hypot(e.point.x - start.x, e.point.y - start.y) > SLIP_PX) clearTimeout(timer)
    }
    const stop = () => clearTimeout(timer)

    map.on('click', onClick)
    map.on('touchstart', onTouchStart)
    map.on('touchmove', onTouchMove)
    map.on('touchend', stop)
    map.on('touchcancel', stop)
    return () => {
      stop()
      map.off('click', onClick)
      map.off('touchstart', onTouchStart)
      map.off('touchmove', onTouchMove)
      map.off('touchend', stop)
      map.off('touchcancel', stop)
    }
  }, [map])

  useEffect(() => {
    if (map) setArea(map, searchPolygon, draftVertices)
  }, [map, searchPolygon, draftVertices])
}
