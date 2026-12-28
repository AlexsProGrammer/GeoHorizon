/** Numbered markers of the best spots, and the arrow that turns the cone. */

import { useEffect, useMemo, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { bearingDeg, destinationPoint } from '../../services/geometry'
import { rankSpots } from '../../services/spots'
import { currentRun, useMapStore } from '../../store/useMapStore'
import { setHandleLine } from './layers'

const HANDLE_DISTANCE_PX = 110
const METRES_PER_PIXEL_AT_ZOOM_0 = 78_271.5 // 512 px tiles, at the equator

// Points up, which is north before it is turned.
const ARROW =
  '<svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true">' +
  '<path d="M12 3 21 20 12 16 3 20Z" fill="#1e78ff" stroke="#fff" stroke-width="2" ' +
  'stroke-linejoin="round"/></svg>'

function element(className: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  return button
}

export function useSpotMarkers(map: maplibregl.Map | null) {
  const result = useMapStore((s) => currentRun(s).result)
  const goal = useMapStore((s) => s.goal)
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const highlight = useMapStore((s) => s.highlight)
  const markers = useRef(new Map<number, HTMLElement>())

  const spots = useMemo(() => {
    if (result?.type !== 'FeatureCollection') return []
    return rankSpots(result, goal, { minScore, maxBlockedDeg }).map((index) => ({
      index,
      at: result.features[index].geometry.coordinates as [number, number],
    }))
  }, [result, goal, minScore, maxBlockedDeg])

  useEffect(() => {
    if (!map) return
    const added = spots.map(({ index, at }, rank) => {
      const button = element('gh-spot')
      button.textContent = String(rank + 1)
      button.addEventListener('click', (e) => {
        e.stopPropagation() // not a click on the map
        useMapStore.getState().focusOn(at)
      })
      button.addEventListener('mouseenter', () => useMapStore.getState().setHighlight(index))
      button.addEventListener('mouseleave', () => useMapStore.getState().setHighlight(null))
      markers.current.set(index, button)
      const marker = new maplibregl.Marker({ element: button, anchor: 'bottom' })
        .setLngLat(at)
        .addTo(map)
      // After addTo, which sets a generic label.
      button.setAttribute('aria-label', `Spot ${rank + 1}`)
      return marker
    })
    return () => {
      added.forEach((marker) => marker.remove())
      markers.current.clear()
    }
  }, [map, spots])

  useEffect(() => {
    markers.current.forEach((button, index) => {
      button.classList.toggle('gh-spot-active', index === highlight)
    })
  }, [highlight, spots])
}

/** Drag the handle around ``centre`` to set the azimuth. */
export function useRotateHandle(map: maplibregl.Map | null, centre: [number, number] | null) {
  const azimuth = useMapStore((s) => s.azimuth)
  const panoramic = useMapStore((s) => s.panoramicMode)
  const place = useRef<() => void>(() => {})
  const latest = useRef({ azimuth, centre })
  latest.current = { azimuth, centre }
  const shown = Boolean(map && centre && !panoramic)

  useEffect(() => {
    if (!map || !shown) return
    const button = element('gh-handle')
    button.title = 'Drag to turn the view direction'
    button.innerHTML = ARROW
    button.addEventListener('click', (e) => e.stopPropagation())
    // Turns and tilts with the map.
    const marker = new maplibregl.Marker({
      element: button, draggable: true, rotationAlignment: 'map', pitchAlignment: 'map',
    })
    let dragging = false

    place.current = () => {
      const { centre, azimuth } = latest.current
      if (!centre) return
      // The same distance on screen at every zoom.
      const metres =
        (HANDLE_DISTANCE_PX *
          METRES_PER_PIXEL_AT_ZOOM_0 *
          Math.cos((centre[1] * Math.PI) / 180)) /
        2 ** map.getZoom()
      const end = destinationPoint(centre[0], centre[1], metres, azimuth)
      setHandleLine(map, [centre, end])
      marker.setRotation(azimuth)
      // While dragging the pointer places the arrow.
      if (!dragging) marker.setLngLat(end)
    }
    place.current()
    marker.addTo(map)
    button.setAttribute('aria-label', 'Turn the view direction')
    marker.on('dragstart', () => (dragging = true))
    marker.on('drag', () => {
      const { centre } = latest.current
      if (!centre) return
      const { lng, lat } = marker.getLngLat()
      useMapStore.getState().set({ azimuth: Math.round(bearingDeg(centre, [lng, lat])) % 360 })
    })
    marker.on('dragend', () => {
      dragging = false
      place.current()
    })
    const onZoom = () => place.current()
    map.on('zoom', onZoom)
    return () => {
      map.off('zoom', onZoom)
      place.current = () => {}
      marker.remove()
      // Not when the whole map is going away.
      if (map.style) setHandleLine(map, null)
    }
  }, [map, shown])

  useEffect(() => place.current(), [azimuth, centre?.[0], centre?.[1]])
}
