import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react'
import { currentRun, useMapStore, viewOfCone, type MapState } from '../store/useMapStore'
import { pointSummary } from '../services/answer'
import type { PointView } from '../services/api'
import { download, pointSpot, toGeoJson, toGpx } from '../services/export'
import AnswerHeader from './AnswerHeader'
import CompareButton from './CompareButton'
import SightPanel from './SightPanel'
import FieldCheckButton from './FieldCheckButton'
import HorizonChart from './HorizonChart'
import MapLink from './MapLink'
import ResultsPanel, { buttonClass } from './ResultsPanel'

/** The result in a few words, or ``null`` without one. */
export function resultHeadline(state: MapState): string | null {
  const { result } = currentRun(state)
  if (!result) return null
  if (result.type === 'Sight') {
    const seen = result.states.filter((s) => s < 2).length
    return `${seen.toLocaleString()} of ${result.meta.count.toLocaleString()} positions see it`
  }
  if (result.type !== 'PointView') return `${result.meta.count.toLocaleString()} positions`
  const summary = pointSummary(result, viewOfCone(state))
  if (state.goal === 'far') {
    const radius = result.meta.settings.radius_km
    return `View distance ${summary.view_distance_km.toFixed(1)} km of ${radius} km`
  }
  const { score } = summary
  return score === null ? 'Not enough data' : `${Math.round(score * 100)}% open`
}

/** The best spots of an area, or the horizon of a point. */
export function ResultContent({ collapsed = false }: { collapsed?: boolean }) {
  const result = useMapStore((s) => currentRun(s).result)
  const searchMode = useMapStore((s) => s.searchMode)
  // The list a checked spot came from.
  const from = useMapStore((s) =>
    s.cameFrom && s.runs[s.cameFrom].result ? s.cameFrom : null)
  const headline = useMapStore(resultHeadline)
  const goal = useMapStore((s) => s.goal)
  const setSearchMode = useMapStore((s) => s.setSearchMode)

  const point = result?.type === 'PointView' ? result : null
  // Read on demand: the cone as it is when the button is pressed.
  const spotOf = (shown: PointView) =>
    pointSpot(shown, viewOfCone(useMapStore.getState()), goal)
  const back = searchMode === 'point' ? from : null

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 py-1.5 empty:hidden">
        {back && (
          <button className={`${buttonClass} flex items-center gap-1`}
            onClick={() => setSearchMode(back)}>
            <ArrowLeft size={12} /> Back to results
          </button>
        )}
        {point && collapsed && <span className="text-xs text-zinc-600">{headline}</span>}
      </div>
      {!collapsed && result && (
        <div className="min-h-0 overflow-y-auto pb-2">
          {result.type === 'PointView' ? (
            <>
              <AnswerHeader result={result} />
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <button className={buttonClass} onClick={() =>
                  download('geohorizon-point.gpx', 'application/gpx+xml',
                    toGpx([spotOf(result)], goal, result.meta.settings.radius_km))}>
                  GPX
                </button>
                <button className={buttonClass} onClick={() =>
                  download('geohorizon-point.geojson', 'application/geo+json',
                    toGeoJson([spotOf(result)]))}>
                  GeoJSON
                </button>
                <MapLink position={result.observer} />
                <CompareButton pick={{
                  label: `${result.observer[1].toFixed(4)}, ${result.observer[0].toFixed(4)}`,
                  lng: result.observer[0], lat: result.observer[1],
                  pathM: result.path_distance_m,
                }} />
                <button className={buttonClass}
                  onClick={() => useMapStore.getState().lookBack(result)}>
                  Look the other way
                </button>
                <FieldCheckButton key={result.observer.join()} result={result} />
              </div>
              <HorizonChart key={result.observer.join()} result={result} />
            </>
          ) : result.type === 'Sight' ? (
            <SightPanel result={result} />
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
      currentRun(s).result !== null ||
      (s.searchMode === 'point' && s.cameFrom !== null && s.runs[s.cameFrom].result !== null),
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
