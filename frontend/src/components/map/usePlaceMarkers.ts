/** Stars for the favourites, and the names of the peaks a point can see. */

import { useEffect } from 'react'
import maplibregl from 'maplibre-gl'
import { visiblePeaks, peakText } from '../../services/peaks'
import { useFavouritesStore } from '../../store/useFavouritesStore'
import { currentRun, useMapStore } from '../../store/useMapStore'
import { openFavourite } from '../FavouritesPanel'

function marker(
  map: maplibregl.Map, at: [number, number], className: string, text: string, label: string,
  onClick: () => void, anchor: maplibregl.PositionAnchor = 'center',
) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.textContent = text
  button.title = label
  button.addEventListener('click', (e) => {
    e.stopPropagation() // not a click on the map
    onClick()
  })
  const added = new maplibregl.Marker({ element: button, anchor }).setLngLat(at).addTo(map)
  // After addTo, which sets a generic label.
  button.setAttribute('aria-label', label)
  return added
}

export function usePlaceMarkers(map: maplibregl.Map | null) {
  const favourites = useFavouritesStore((s) => s.favourites)
  const shown = useFavouritesStore((s) => s.showOnMap)
  const point = useMapStore((s) => {
    const { result } = currentRun(s)
    return s.searchMode === 'point' && result?.type === 'PointView' ? result : null
  })

  // Another device may have changed the list meanwhile.
  useEffect(() => {
    const load = () => void useFavouritesStore.getState().load()
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [])

  useEffect(() => {
    if (!map || !shown) return
    const added = favourites.flatMap((f) => f.lng === null || f.lat === null ? [] : [
      marker(map, [f.lng, f.lat], 'gh-star', '★', `Favourite ${f.name}`,
        () => openFavourite(f.view)),
    ])
    return () => added.forEach((m) => m.remove())
  }, [map, favourites, shown])

  useEffect(() => {
    if (!map || !point) return
    const added = visiblePeaks(point).map((peak) =>
      marker(map, [peak.lng, peak.lat], 'gh-peak', peak.name, peakText(peak),
        () => useMapStore.getState().focusOn([peak.lng, peak.lat]), 'bottom'))
    return () => added.forEach((m) => m.remove())
  }, [map, point])
}
