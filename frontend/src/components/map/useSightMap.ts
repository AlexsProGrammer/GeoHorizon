/** "See a target" on the map: the target, from where it is seen, and the picked position. */

import { useEffect, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { cellCentre, sightPixels } from '../../services/sight'
import { currentRun, isFaded, useMapStore } from '../../store/useMapStore'
import { removeSight, setSight, setSightOpacity } from './layers'

export function useSightMap(map: maplibregl.Map | null) {
  const mode = useMapStore((s) => s.searchMode)
  const result = useMapStore((s) => {
    const { result } = currentRun(s)
    return s.searchMode === 'sight' && result?.type === 'Sight' ? result : null
  })
  const target = useMapStore((s) => s.sightTarget)
  const selected = useMapStore((s) => s.sightSelected)
  const red = useMapStore((s) => s.night === 'red')
  const opacity = useMapStore((s) => s.heatOpacity)
  const faded = useMapStore(isFaded)
  const canvas = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!map) return
    if (!result) return removeSight(map)
    const image = sightPixels(result, red)
    canvas.current ??= document.createElement('canvas')
    canvas.current.width = image.width
    canvas.current.height = image.height
    canvas.current.getContext('2d')!.putImageData(
      new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0,
    )
    setSight(map, canvas.current, result.meta.grid.corners)
  }, [map, result, red])

  useEffect(() => {
    if (map) setSightOpacity(map, faded ? opacity * 0.3 : opacity)
  }, [map, result, opacity, faded])

  useEffect(() => {
    if (!map || mode !== 'sight' || !target) return
    const marker = new maplibregl.Marker({ color: '#7c3aed', draggable: true })
      .setLngLat([target.lng, target.lat])
      .addTo(map)
    marker.getElement().setAttribute('aria-label', target.name ?? 'Target')
    marker.getElement().addEventListener('click', (e) => e.stopPropagation())
    marker.on('dragend', () => {
      const { lng, lat } = marker.getLngLat()
      useMapStore.getState().setSightTarget({ lng, lat, summit: false })
    })
    return () => void marker.remove()
  }, [map, mode, target])

  useEffect(() => {
    if (!map || !result || selected === null || selected >= result.cells.length) return
    const ring = document.createElement('div')
    ring.className = 'gh-selected'
    const marker = new maplibregl.Marker({ element: ring })
      .setLngLat(cellCentre(result.meta.grid, result.cells[selected]))
      .addTo(map)
    return () => void marker.remove()
  }, [map, result, selected])
}
