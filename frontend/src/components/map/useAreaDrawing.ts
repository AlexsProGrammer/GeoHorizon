import { useEffect } from 'react'
import type maplibregl from 'maplibre-gl'
import { useDataStore } from '../../store/useDataStore'
import { nearestSight } from '../../services/sight'
import { nearestPosition } from '../../services/skyline'
import { currentRun, useMapStore } from '../../store/useMapStore'
import { LAYERS, OBSTACLE_LAYERS, setArea } from './layers'

const LONG_PRESS_MS = 500
const SLIP_PX = 10 // a finger that moves this far is dragging the map

/** Map clicks: an area corner, the observer, or the target, as the mode asks. */
export function useAreaDrawing(map: maplibregl.Map | null) {
  const searchPolygon = useMapStore((s) => s.searchPolygon)
  const draftVertices = useMapStore((s) => s.draftVertices)

  useEffect(() => {
    if (!map) return
    const place = ({ lng, lat }: maplibregl.LngLat) => {
      const state = useMapStore.getState()
      if (state.searchMode === 'point') state.placeObserver(lng, lat)
      else if (state.searchMode === 'sight' && !state.sightTarget) {
        state.setSightTarget({ lng, lat, summit: false })
      } else state.addDraftVertex([lng, lat])
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let start = { x: 0, y: 0 }
    let pressed = false // the click that may follow a long press is not another one

    // With a result on the map, a click asks about a position of it.
    const selectPosition = ({ lng, lat }: maplibregl.LngLat) => {
      const state = useMapStore.getState()
      const { result } = currentRun(state)
      if (!state.searchPolygon) return false
      if (state.searchMode === 'area' && result?.type === 'FeatureCollection') {
        state.select(nearestPosition(result, lng, lat))
      } else if (state.searchMode === 'sight' && state.sightTarget && result?.type === 'Sight') {
        state.selectSight(nearestSight(result, lng, lat))
      } else return false
      return true
    }

    const onClick = (e: maplibregl.MapMouseEvent) => {
      if (pressed) return
      if (!editObstacle(e.point) && !selectPosition(e.lngLat)) placeByClick(e)
    }
    const placeByClick = (e: maplibregl.MapMouseEvent) => {
      // Without a mouse, a tap on a result only shows its information.
      if (window.matchMedia('(hover: none)').matches) {
        const layers = Object.values(LAYERS)
        if (map.queryRenderedFeatures(e.point, { layers }).length) return
      }
      place(e.lngLat)
    }
    // While the obstacle layer is shown, a click on a shape asks for its height.
    const editObstacle = (point: maplibregl.Point) => {
      const layers = OBSTACLE_LAYERS.map((l) => l.id).filter((id) => map.getLayer(id))
      if (!layers.length) return false
      const [hit] = map.queryRenderedFeatures(point, { layers })
      if (!hit) return false
      const { osm_type, osm_id, height, by_hand } = hit.properties
      useDataStore.getState().edit({
        osmType: String(osm_type),
        osmId: Number(osm_id),
        kind: hit.sourceLayer === 'buildings' ? 'building' : 'forest',
        // Vector tiles hold 32-bit numbers.
        height: typeof height === 'number' ? Math.round(height * 10) / 10 : null,
        byHand: Boolean(by_hand),
      })
      return true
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
