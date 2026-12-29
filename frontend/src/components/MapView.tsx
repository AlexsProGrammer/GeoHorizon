import { useEffect, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { useDataStore } from '../store/useDataStore'
import { activeWarnings, currentRun, isFaded, useMapStore } from '../store/useMapStore'
import {
  destinationPoint, distanceM, pointInCoverage, polygonCentre, uncoveredArea,
} from '../services/geometry'
import { useLiveArea } from '../hooks/useLiveArea'
import AreaBar from './AreaBar'
import { OBSTACLE_WARNINGS } from '../services/warnings'
import Compass from './Compass'
import HeightEditor from './HeightEditor'
import HoverTooltip from './HoverTooltip'
import {
  previewCentre,
  setCone,
  setCoverage,
  setDataLayers,
  setHillshade,
  setRay,
  setResult,
  setResultStyle,
  setTerrain,
  setUncovered,
} from './map/layers'
import { useAreaDrawing } from './map/useAreaDrawing'
import { useAreaEditing } from './map/useAreaEditing'
import { useHeatmap } from './map/useHeatmap'
import { useHover } from './map/useHover'
import { useMap } from './map/useMap'
import { useRotateHandle, useSpotMarkers } from './map/useViewMarkers'

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null)
  const map = useMap(containerRef)
  useAreaDrawing(map)
  useHover(map)
  useSpotMarkers(map)
  useAreaEditing(map)
  const range = useHeatmap(map)
  const area = useLiveArea()

  const searchMode = useMapStore((s) => s.searchMode)
  const observer = useMapStore((s) => s.observer)
  const searchPolygon = useMapStore((s) => s.searchPolygon)
  const draftVertices = useMapStore((s) => s.draftVertices)
  const radiusKm = useMapStore((s) => s.radiusKm)
  const azimuth = useMapStore((s) => s.azimuth)
  const fov = useMapStore((s) => (s.panoramicMode ? 360 : s.fov))
  const result = useMapStore((s) => currentRun(s).result)
  const faded = useMapStore(isFaded)
  const legendVisibility = useMapStore((s) => s.legendVisibility)
  const dataset = useMapStore((s) => s.dataset)
  const datasets = useMapStore((s) => s.datasets)
  const exaggeration = useMapStore((s) => s.terrainExaggeration)

  // With an area result the cone only belongs to the selected position; without one,
  // only the arrow shows its direction, at the edge of the area.
  const selected = useMapStore((s) => s.selected)
  const overResult = searchMode === 'area' && result?.type === 'FeatureCollection' &&
    searchPolygon !== null
  const ring = searchPolygon?.geometry.coordinates[0].slice(0, -1) as [number, number][] | undefined
  const middle = ring ? polygonCentre(ring) : null
  const reachM = ring && middle ? Math.max(...ring.map((v) => distanceM(middle, v))) : 0
  const at = overResult && selected !== null
    ? (result.features[selected]?.geometry.coordinates as [number, number] | undefined) ?? null
    : null
  const centre = overResult
    ? at
    : previewCentre(searchMode, observer, searchPolygon, draftVertices)

  useEffect(() => {
    if (!map) return
    const radius = overResult ? Math.min(radiusKm, reachM / 1000) : radiusKm
    setCone(map, centre, radius, azimuth, fov, overResult)
  }, [map, centre?.[0], centre?.[1], overResult, reachM, radiusKm, azimuth, fov])

  useRotateHandle(map, centre ?? (overResult ? middle : null), overResult && !at ? reachM : null)

  useEffect(() => {
    if (!map || searchMode !== 'point' || !observer) return
    const marker = new maplibregl.Marker({ color: '#1e78ff' }).setLngLat(observer).addTo(map)
    return () => void marker.remove()
  }, [map, searchMode, observer])

  // The heatmap shows an area result; its dots are only drawn when asked for.
  const showPositions = useMapStore((s) => s.showPositions)
  const drawn = result?.type === 'FeatureCollection'
    ? (showPositions ? area.result : null)
    : result
  useEffect(() => {
    if (map) setResult(map, drawn)
  }, [map, drawn])

  const goal = useMapStore((s) => s.goal)
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const resultRadiusKm = result?.meta.settings.radius_km ?? radiusKm
  useEffect(() => {
    if (!map) return
    setResultStyle(map, {
      visibility: legendVisibility, outdated: faded, goal, radiusKm: resultRadiusKm,
      minScore, maxBlockedDeg,
    })
  }, [map, legendVisibility, faded, goal, resultRadiusKm, minScore, maxBlockedDeg])

  const chartAzimuth = useMapStore((s) => s.chartAzimuth)
  useEffect(() => {
    if (!map) return
    const point = result?.type === 'PointView' ? result : null
    const entry = point?.horizon.find((h) => h.azimuth === chartAzimuth)
    if (!point || !entry) return setRay(map, null)
    const [lng, lat] = point.observer
    // As far as the point that limits the view in this direction.
    const km = entry.blocker_km || point.meta.settings.radius_km
    setRay(map, [point.observer, destinationPoint(lng, lat, km * 1000, entry.azimuth)])
  }, [map, result, chartAzimuth])

  const imported = useDataStore((s) => s.imported)
  const showElevation = useDataStore((s) => s.showElevation)
  const showObstacleCoverage = useDataStore((s) => s.showObstacleCoverage)
  const showObstacles = useDataStore((s) => s.showObstacles)
  const showMeasured = useDataStore((s) => s.showMeasured)
  const heightsRevision = useDataStore((s) => s.heightsRevision)
  useEffect(() => {
    if (!map) return
    const show = { showElevation, showObstacleCoverage, showObstacles, showMeasured }
    setDataLayers(map, imported, show, heightsRevision)
  }, [map, imported, showElevation, showObstacleCoverage, showObstacles, showMeasured,
    heightsRevision])

  const incomplete = useMapStore((s) =>
    activeWarnings(s).some((w) => OBSTACLE_WARNINGS.includes(w.code)),
  )
  const calculatedArea = result?.type === 'FeatureCollection' ? result.meta.settings.search_area : null
  const hatched = searchMode === 'area' ? (calculatedArea ?? searchPolygon?.geometry ?? null) : null
  useEffect(() => {
    if (!map) return
    const covered = imported.filter((d) => d.kind === 'obstacles').map((d) => d.coverage)
    setUncovered(map, incomplete && hatched ? uncoveredArea(hatched, covered) : null)
  }, [map, incomplete, hatched, imported])

  const hillShading = useMapStore((s) => s.hillShading)
  useEffect(() => {
    if (map) setHillshade(map, dataset, hillShading)
  }, [map, dataset, hillShading])

  const coverage = datasets.find((d) => d.filename === dataset)
  useEffect(() => {
    if (map) setCoverage(map, coverage?.coverage ?? null)
  }, [map, coverage])

  // Only when another dataset is chosen, not each time the list is reloaded.
  const coverageName = coverage?.filename
  useEffect(() => {
    if (!map || !coverage) return
    // A position or area that is already set, for example from a link, stays in view.
    const { searchMode, observer, searchPolygon } = useMapStore.getState()
    if (searchMode === 'point' && observer && pointInCoverage(...observer, coverage.coverage)) {
      map.jumpTo({ center: observer, zoom: 13 })
    } else if (searchMode === 'area' && searchPolygon) {
      const ring = searchPolygon.geometry.coordinates[0] as [number, number][]
      const bounds = ring.reduce((b, v) => b.extend(v), new maplibregl.LngLatBounds(ring[0], ring[0]))
      map.fitBounds(bounds, { padding: 48, duration: 0 })
    } else {
      map.fitBounds(coverage.bounds, { padding: 24, duration: 0 })
    }
  }, [map, coverageName])

  // Must stay above the flight below: one that starts before the terrain is switched on
  // crashes MapLibre 4.
  useEffect(() => {
    if (map) setTerrain(map, dataset, exaggeration)
  }, [map, dataset, exaggeration])

  const focus = useMapStore((s) => s.focus)
  useEffect(() => {
    if (map && focus) map.flyTo({ center: focus.center, zoom: Math.max(14, map.getZoom()) })
  }, [map, focus])

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      <Compass map={map} />
      <HoverTooltip />
      <HeightEditor />
      {range && (
        <p className="pointer-events-none absolute bottom-24 left-1/2 z-10 w-max max-w-[90%] -translate-x-1/2 rounded-full border border-amber-400 bg-amber-50/95 px-3 py-1 text-xs font-semibold text-amber-900 shadow max-md:bottom-32">
          Colours compare within this area ({Math.round(range[0] * 100)}–
          {Math.round(range[1] * 100)}%). Green does not mean good.
        </p>
      )}
      {searchMode === 'area' && <AreaBar map={map} />}
    </div>
  )
}
