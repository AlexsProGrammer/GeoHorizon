import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react'
import { currentRun, useMapStore, type MapState } from '../store/useMapStore'
import { download, pointSpot, toGeoJson, toGpx } from '../services/export'
import FieldCheckButton from './FieldCheckButton'
import HorizonChart from './HorizonChart'
import MapLink from './MapLink'
import ResultsPanel, { buttonClass } from './ResultsPanel'

/** The result in a few words, or ``null`` without one. */
export function resultHeadline(state: MapState): string | null {
  const { result } = currentRun(state)
  if (!result) return null
  if (result.type !== 'PointView') return `${result.meta.count.toLocaleString()} positions`
  if (state.goal === 'far') {
    const radius = result.meta.settings.radius_km
    return `View distance ${result.summary.view_distance_km.toFixed(1)} km of ${radius} km`
  }
  const { score } = result.summary
  return score === null ? 'Not enough data' : `${Math.round(score * 100)}% open`
}

/** The best spots of an area, or the horizon of a point. */
export function ResultContent({ collapsed = false }: { collapsed?: boolean }) {
  const result = useMapStore((s) => currentRun(s).result)
  const searchMode = useMapStore((s) => s.searchMode)
  const hasAreaResult = useMapStore((s) => Boolean(s.runs.area.result))
  const headline = useMapStore(resultHeadline)
  const goal = useMapStore((s) => s.goal)
  const setSearchMode = useMapStore((s) => s.setSearchMode)

  const point = result?.type === 'PointView' ? result : null
  const back = searchMode === 'point' && hasAreaResult

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 py-1.5 empty:hidden">
        {back && (
          <button className={`${buttonClass} flex items-center gap-1`}
            onClick={() => setSearchMode('area')}>
            <ArrowLeft size={12} /> Back to results
          </button>
        )}
        {point && (
          <>
            <span className="text-xs text-zinc-600">{headline}</span>
            <button className={buttonClass} onClick={() =>
              download('geohorizon-point.gpx', 'application/gpx+xml',
                toGpx([pointSpot(point)], goal, point.meta.settings.radius_km))}>
              GPX
            </button>
            <button className={buttonClass} onClick={() =>
              download('geohorizon-point.geojson', 'application/geo+json',
                toGeoJson([pointSpot(point)]))}>
              GeoJSON
            </button>
            <MapLink position={point.observer} />
            <FieldCheckButton key={point.observer.join()} result={point} />
          </>
        )}
      </div>
      {!collapsed && result && (
        <div className="min-h-0 overflow-y-auto pb-2">
          {result.type === 'PointView' ? (
            <HorizonChart result={result} />
          ) : (
            <ResultsPanel />
          )}
        </div>
      )}
    </>
  )
}

/** Below the map on wide screens. */
export default function BottomPanel() {
  const shown = useMapStore(
    (s) =>
      currentRun(s).result !== null || (s.searchMode === 'point' && s.runs.area.result !== null),
  )
  const [open, setOpen] = useState(true)
  const selected = useMapStore((s) => s.selected)
  useEffect(() => {
    if (selected !== null) setOpen(true)
  }, [selected])
  if (!shown) return null

  return (
    <div className="relative flex max-h-[45%] shrink-0 flex-col border-t border-zinc-200 bg-white px-3">
      <ResultContent collapsed={!open} />
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={open ? 'Hide the panel' : 'Show the panel'}
        className="absolute right-3 top-1.5 rounded p-1 text-zinc-500 hover:bg-zinc-100"
      >
        {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
      </button>
      {!open && <div className="h-7" />}
    </div>
  )
}
