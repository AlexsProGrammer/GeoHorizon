import { useEffect, useState, type RefObject } from 'react'
import maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Protocol } from 'pmtiles'
import { loadMapStyle } from '../../services/mapStyle'
import { currentPhoneFeatures } from '../../services/phone'
import { useMapStore } from '../../store/useMapStore'
import { addOverlays } from './layers'
import { nightStart } from './useNightMap'

maplibregl.addProtocol('pmtiles', new Protocol().tile)

// Used until the coverage of a dataset is known.
const DEFAULT_CENTER: [number, number] = [12.65, 47.95]

/** Creates the map once. Returns it when its style and layers are ready. */
export function useMap(container: RefObject<HTMLDivElement>): maplibregl.Map | null {
  const [ready, setReady] = useState<maplibregl.Map | null>(null)

  useEffect(() => {
    let map: maplibregl.Map | null = null
    let removed = false
    loadMapStyle()
      .then((style) => {
        if (removed || !container.current) return
        const start = nightStart(style)
        const created = new maplibregl.Map({
          container: container.current,
          style: start.style,
          center: DEFAULT_CENTER,
          zoom: 12,
          // Lets the camera get close to the ground without going below it.
          maxPitch: 85,
          maxZoom: 22,
        })
        map = created
        start.remember(created)
        created.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
        // Browsers only tell the position over HTTPS or on localhost.
        if (currentPhoneFeatures().location) {
          created.addControl(new maplibregl.GeolocateControl({
            positionOptions: { enableHighAccuracy: true },
            trackUserLocation: true,
            showAccuracyCircle: true,
          }), 'top-right')
        }
        created.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')
        created.on('load', () => {
          addOverlays(created)
          setReady(created)
        })
      })
      .catch((error: Error) => useMapStore.getState().showNotice(error.message))

    return () => {
      removed = true
      setReady(null)
      map?.remove()
    }
  }, [container])

  return ready
}
