import { useEffect, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import { isOutdated, useMapStore } from '../store/useMapStore'
import Compass from './Compass'
import HoverTooltip from './HoverTooltip'
import { previewCentre, setCone, setCoverage, setResult, setResultStyle, setTerrain } from './map/layers'
import { useAreaDrawing } from './map/useAreaDrawing'
import { useHover } from './map/useHover'
import { useMap } from './map/useMap'

export default function MapView() {
  const containerRef = useRef<HTMLDivElement>(null)
  const map = useMap(containerRef)
  useAreaDrawing(map)
  useHover(map)

  const searchMode = useMapStore((s) => s.searchMode)
  const observer = useMapStore((s) => s.observer)
  const searchPolygon = useMapStore((s) => s.searchPolygon)
  const draftVertices = useMapStore((s) => s.draftVertices)
  const radiusKm = useMapStore((s) => s.radiusKm)
  const azimuth = useMapStore((s) => s.azimuth)
  const fov = useMapStore((s) => (s.panoramicMode ? 360 : s.fov))
  const result = useMapStore((s) => s.result)
  const outdated = useMapStore(isOutdated)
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

  useEffect(() => {
    if (!map || searchMode !== 'point' || !observer) return
    const marker = new maplibregl.Marker({ color: '#1e78ff' }).setLngLat(observer).addTo(map)
    return () => void marker.remove()
  }, [map, searchMode, observer])

  useEffect(() => {
    if (map) setResult(map, result)
  }, [map, result])

  useEffect(() => {
    if (map) setResultStyle(map, legendVisibility, outdated)
  }, [map, legendVisibility, outdated])

  const coverage = datasets.find((d) => d.filename === dataset)
  useEffect(() => {
    if (!map) return
    setCoverage(map, coverage?.coverage ?? null)
    if (coverage) map.fitBounds(coverage.bounds, { padding: 24, duration: 0 })
  }, [map, coverage])

  useEffect(() => {
    if (map) setTerrain(map, dataset, exaggeration)
  }, [map, dataset, exaggeration])

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      <Compass map={map} />
      <HoverTooltip />
      {searchMode === 'area' && (
        <div className="absolute bottom-6 left-1/2 z-10 flex w-max max-w-[94%] -translate-x-1/2 items-center gap-2 rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 shadow-lg">
          <span className="text-xs text-zinc-600">
            {searchPolygon
              ? 'Area set: adjust or click Search Area'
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
