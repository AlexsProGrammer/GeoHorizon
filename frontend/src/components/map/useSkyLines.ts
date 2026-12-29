/** Lines towards the sun, moon or planet, and to the sun on the longest and shortest day. */

import { useEffect, useMemo } from 'react'
import type maplibregl from 'maplibre-gl'
import { useSkyView } from '../../hooks/useSky'
import { destinationPoint } from '../../services/geometry'
import { useMapStore } from '../../store/useMapStore'
import { setSkyLines } from './layers'

const LENGTH_KM = 5

export function useSkyLines(map: maplibregl.Map | null) {
  const { view, disc, at, sky } = useSkyView()
  const radiusKm = useMapStore((s) => s.radiusKm)
  const year = view?.moment.getFullYear()
  const extremes = useMemo(
    () => (sky && at && year && view?.body === 'Sun' ? sky.solstices(at.place, year) : []),
    [sky, at, year, view?.body],
  )

  useEffect(() => {
    if (!map) return
    if (!at || !disc) return setSkyLines(map, null)
    const { lng, lat } = at.place
    const towards = (azimuth: number) =>
      [[lng, lat], destinationPoint(lng, lat, Math.min(radiusKm, LENGTH_KM) * 1000, azimuth)] as
        [number, number][]
    setSkyLines(map, {
      now: towards(disc.azimuth),
      year: extremes.map((e) => towards(e.azimuth)),
    })
  }, [map, at, disc?.azimuth, extremes, radiusKm])
}
