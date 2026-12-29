import { useEffect } from 'react'
import type maplibregl from 'maplibre-gl'
import { fetchElevation } from '../../services/api'
import { liveHorizon } from '../../services/answer'
import { groundTooltip } from '../../services/ground'
import { bearingDeg, nearestHorizonEntry } from '../../services/geometry'
import { areaDotLines, arcLines } from '../../services/hover'
import { nearestSight, sightText } from '../../services/sight'
import { liveResult, nearestPosition } from '../../services/skyline'
import { currentRun, useMapStore, type HoverInfo } from '../../store/useMapStore'
import { LAYERS } from './layers'

const ELEVATION_DELAY_MS = 150

// Friendly labels for the layers in public/style.json (OpenMapTiles schema).
const LAYER_LABELS: Record<string, string> = {
  water: 'Water',
  landcover: 'Land cover',
  landuse: 'Land use',
  roads: 'Road',
  'roads-casing': 'Road',
  buildings: 'Building',
}

const CLASS_LABELS: [string, string][] = [
  ['wood', 'Forest'],
  ['forest', 'Forest'],
  ['grass', 'Grass'],
  ['meadow', 'Grass'],
  ['residential', 'Residential'],
  ['industrial', 'Industrial'],
  ['park', 'Park'],
]

function baseMapLabels(features: maplibregl.MapGeoJSONFeature[]): string[] {
  const labels = features
    .filter((f) => f.layer.id in LAYER_LABELS)
    .map((f) => {
      const cls = String(f.properties.class ?? '')
      const known = CLASS_LABELS.find(([part]) => cls.includes(part))
      return known?.[1] ?? (f.properties.name as string | undefined) ?? LAYER_LABELS[f.layer.id]
    })
  return [...new Set(labels)].slice(0, 4)
}

function resultLines(map: maplibregl.Map, e: maplibregl.MapMouseEvent): string[] {
  const state = useMapStore.getState()
  const { result } = currentRun(state)
  if (result?.type === 'FeatureCollection') {
    // Every position of the heatmap, with the values of the cone as it is.
    const at = nearestPosition(result, e.lngLat.lng, e.lngLat.lat)
    if (at === null) return []
    const live = liveResult(result, state.runs.area.layers, state.settled) ?? result
    return areaDotLines(live.features[at].properties)
  }
  if (result?.type === 'Sight') {
    const at = nearestSight(result, e.lngLat.lng, e.lngLat.lat)
    return at === null ? [] : [sightText(result.states[at], result.missed_m[at])]
  }
  if (result?.type !== 'PointView') return []
  const { lng, lat } = e.lngLat
  // An arc covers many directions: describe the one under the cursor.
  if (map.queryRenderedFeatures(e.point, { layers: [LAYERS.arcs] }).length) {
    const entry = nearestHorizonEntry(
      liveHorizon(result, state.targetAltitudeDeg),
      bearingDeg(result.observer, [lng, lat]),
    )
    return entry ? arcLines(entry) : []
  }
  const { ground } = state
  if (!ground || ground.id !== state.runs.point.resultId) return []
  const radiusM = result.meta.settings.radius_km * 1000
  return groundTooltip(ground.image, result.observer, radiusM, lng, lat) ?? []
}

export function useHover(map: maplibregl.Map | null) {
  useEffect(() => {
    if (!map) return
    let hover: HoverInfo | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    // Raised on every move, so that late answers are dropped.
    let token = 0

    const show = (changes: Partial<HoverInfo>) => {
      if (!hover) return
      hover = { ...hover, ...changes }
      useMapStore.getState().setHover(hover)
    }

    const onMove = (e: maplibregl.MapMouseEvent) => {
      const { lng, lat } = e.lngLat
      const moving = map.isMoving()
      hover = {
        x: e.point.x,
        y: e.point.y,
        lng,
        lat,
        elevation: hover?.elevation ?? null,
        features: hover?.features ?? [],
        detail: moving ? [] : resultLines(map, e),
      }
      show({})

      clearTimeout(timer)
      const current = ++token
      if (moving) return
      // The costly lookups wait until the pointer rests.
      timer = setTimeout(() => {
        show({ features: baseMapLabels(map.queryRenderedFeatures(e.point)) })
        const { dataset } = useMapStore.getState()
        if (!dataset) return
        fetchElevation(lng, lat, dataset)
          .then(({ elevation }) => current === token && show({ elevation }))
          .catch(() => current === token && show({ elevation: null }))
      }, ELEVATION_DELAY_MS)
    }

    const onOut = () => {
      clearTimeout(timer)
      token++
      hover = null
      useMapStore.getState().setHover(null)
    }

    map.on('mousemove', onMove)
    map.on('mouseout', onOut)
    return () => {
      map.off('mousemove', onMove)
      map.off('mouseout', onOut)
      onOut()
    }
  }, [map])
}
