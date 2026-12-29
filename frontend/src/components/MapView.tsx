import { useEffect, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { useDataStore } from '../store/useDataStore'
import { activeWarnings, currentRun, isFaded, useMapStore } from '../store/useMapStore'
import { destinationPoint, pointInCoverage, uncoveredArea } from '../services/geometry'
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
import { useHover } from './map/useHover'
import { useMap } from './map/useMap'
import { useRotateHandle, useSpotMarkers } from './map/useViewMarkers'

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null)
  const map = useMap(containerRef)
  useAreaDrawing(map)
  useHover(map)
  useSpotMarkers(map)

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
  const finishArea = useMapStore((s) => s.finishArea)
  const clearArea = useMapStore((s) => s.clearArea)

  useEffect(() => {
    if (!map) return
    const centre = previewCentre(searchMode, observer, searchPolygon, draftVertices)
    setCone(map, centre, radiusKm, azimuth, fov)
  }, [map, searchMode, observer, searchPolygon, draftVertices, radiusKm, azimuth, fov])

  useRotateHandle(map, previewCentre(searchMode, observer, searchPolygon, draftVertices))

  useEffect(() => {
    if (!map || searchMode !== 'point' || !observer) return
    const marker = new maplibregl.Marker({ color: '#1e78ff' }).setLngLat(observer).addTo(map)
    return () => void marker.remove()
  }, [map, searchMode, observer])

  useEffect(() => {
    if (map) setResult(map, result)
  }, [map, result])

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
      {searchMode === 'area' && (
        <div className="absolute bottom-6 left-1/2 z-10 max-md:bottom-14 flex w-max max-w-[94%] -translate-x-1/2 items-center gap-2 rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 shadow-lg">
          <span className="text-xs text-zinc-600">
            {searchPolygon
              ? 'Area set: adjust or click Calculate'
              : draftVertices.length < 3
                ? 'Click the map to add corners'
                : 'Add more corners or finish the area'}
          </span>
          {draftVertices.length >= 3 && (
            <button
              onClick={finishArea}
              className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Finish area
            </button>
          )}
          <button
            onClick={clearArea}
            className="rounded bg-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-300"
          >
            Clear
          </button>
        </div>
      )}
    </div>
  )
}
