/**
 * Change the drawn area: drag a corner, drag the middle of a side to add one,
 * right click or long press a corner to remove it, drag the inside to move all.
 */

import { useEffect } from 'react'
import maplibregl from 'maplibre-gl'
import { currentRun, useMapStore } from '../../store/useMapStore'
import { setArea } from './layers'

const LONG_PRESS_MS = 500
type Ring = [number, number][]

export function useAreaEditing(map: maplibregl.Map | null) {
  const polygon = useMapStore((s) => s.searchPolygon)
  const active = useMapStore(
    (s) =>
      s.searchMode !== 'point' &&
      // Over a result, dragging moves the map unless editing was asked for.
      (s.editingArea || currentRun(s).result === null),
  )

  useEffect(() => {
    if (!map || !polygon || !active) return
    const ring = polygon.geometry.coordinates[0].slice(0, -1) as Ring
    const preview = (vertices: Ring) =>
      setArea(map, {
        type: 'Feature', properties: {},
        geometry: { type: 'Polygon', coordinates: [[...vertices, vertices[0]]] },
      }, [])
    const commit = (vertices: Ring) => useMapStore.getState().setArea(vertices)

    const handle = (className: string, label: string, at: [number, number]) => {
      const element = document.createElement('div')
      element.className = className
      element.title = label
      element.addEventListener('click', (e) => e.stopPropagation()) // not a click on the map
      const marker = new maplibregl.Marker({ element, draggable: true }).setLngLat(at).addTo(map)
      element.setAttribute('aria-label', label)
      return { element, marker }
    }
    const drag = (marker: maplibregl.Marker, vertices: (at: [number, number]) => Ring) => {
      const moved = () => {
        const { lng, lat } = marker.getLngLat()
        return vertices([lng, lat])
      }
      marker.on('drag', () => preview(moved()))
      marker.on('dragend', () => commit(moved()))
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    const stopTimer = () => clearTimeout(timer)
    const markers = ring.flatMap((corner, i) => {
      const { element, marker } = handle('gh-corner', `Corner ${i + 1}`, corner)
      drag(marker, (at) => ring.map((v, k) => (k === i ? at : v)))
      const remove = () => useMapStore.getState().removeVertex(i)
      element.addEventListener('contextmenu', (e) => {
        e.preventDefault()
        e.stopPropagation()
        remove()
      })
      element.addEventListener('touchstart', () => (timer = setTimeout(remove, LONG_PRESS_MS)))
      element.addEventListener('touchend', stopTimer)
      marker.on('dragstart', stopTimer)

      const next = ring[(i + 1) % ring.length]
      const half: [number, number] = [(corner[0] + next[0]) / 2, (corner[1] + next[1]) / 2]
      const middle = handle('gh-midpoint', `Add a corner after ${i + 1}`, half)
      drag(middle.marker, (at) => [...ring.slice(0, i + 1), at, ...ring.slice(i + 1)])
      return [marker, middle.marker]
    })

    let endMove = () => {}
    const startMove = (e: maplibregl.MapLayerMouseEvent | maplibregl.MapLayerTouchEvent) => {
      if ('points' in e ? e.points.length !== 1 : e.originalEvent.button !== 0) return
      // Markers report their presses to the map too; they move on their own.
      if (e.originalEvent.target !== map.getCanvas()) return
      e.preventDefault() // the map stays where it is
      const from = e.lngLat
      let moved: Ring | null = null
      const move = (to: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
        const [dx, dy] = [to.lngLat.lng - from.lng, to.lngLat.lat - from.lat]
        moved = ring.map(([x, y]) => [x + dx, y + dy])
        preview(moved)
        markers.forEach((marker) => marker.remove())
      }
      endMove = () => {
        map.off('mousemove', move)
        map.off('touchmove', move)
        window.removeEventListener('mouseup', endMove)
        window.removeEventListener('touchend', endMove)
        if (moved) commit(moved)
      }
      map.on('mousemove', move)
      map.on('touchmove', move)
      window.addEventListener('mouseup', endMove)
      window.addEventListener('touchend', endMove)
    }
    const cursor = (value: string) => () => (map.getCanvas().style.cursor = value)
    const over = cursor('move')
    const out = cursor('')
    map.on('mousedown', 'gh-search-fill', startMove)
    map.on('touchstart', 'gh-search-fill', startMove)
    map.on('mouseenter', 'gh-search-fill', over)
    map.on('mouseleave', 'gh-search-fill', out)

    return () => {
      stopTimer()
      endMove = () => {}
      markers.forEach((marker) => marker.remove())
      map.off('mousedown', 'gh-search-fill', startMove)
      map.off('touchstart', 'gh-search-fill', startMove)
      map.off('mouseenter', 'gh-search-fill', over)
      map.off('mouseleave', 'gh-search-fill', out)
      if (map.style) out()
    }
  }, [map, polygon, active])
}
