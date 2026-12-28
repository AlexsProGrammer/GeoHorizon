import { useState } from 'react'
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react'
import { currentRun, useMapStore } from '../store/useMapStore'
import { download, pointSpot, toGeoJson, toGpx } from '../services/export'
import { geoUri } from '../services/share'
import HorizonChart from './HorizonChart'
import ResultsPanel, { buttonClass } from './ResultsPanel'

/** Below the map: the best spots of an area, or the horizon of a point. */
export default function BottomPanel() {
  const result = useMapStore((s) => currentRun(s).result)
  const searchMode = useMapStore((s) => s.searchMode)
  const hasAreaResult = useMapStore((s) => Boolean(s.runs.area.result))
  const goal = useMapStore((s) => s.goal)
  const setSearchMode = useMapStore((s) => s.setSearchMode)
  const [open, setOpen] = useState(true)

  const back = searchMode === 'point' && hasAreaResult
  if (!result && !back) return null

  const point = result?.type === 'PointView' ? result : null
  const radiusKm = point?.meta.settings.radius_km ?? 1

  return (
    <div className="flex max-h-[45%] shrink-0 flex-col border-t border-zinc-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        {back && (
          <button className={`${buttonClass} flex items-center gap-1`}
            onClick={() => setSearchMode('area')}>
            <ArrowLeft size={12} /> Back to results
          </button>
        )}
        {point && (
          <>
            <span className="text-xs text-zinc-600">
              {goal === 'far'
                ? `View distance ${point.summary.view_distance_km.toFixed(1)} km of ${radiusKm} km`
                : point.summary.score === null
                  ? 'Not enough data'
                  : `${Math.round(point.summary.score * 100)}% open`}
            </span>
            <button className={buttonClass} onClick={() =>
              download('geohorizon-point.gpx', 'application/gpx+xml',
                toGpx([pointSpot(point)], goal, radiusKm))}>
              GPX
            </button>
            <button className={buttonClass} onClick={() =>
              download('geohorizon-point.geojson', 'application/geo+json',
                toGeoJson([pointSpot(point)]))}>
              GeoJSON
            </button>
            <a className={buttonClass} href={geoUri(point.observer)}>Open in maps</a>
          </>
        )}
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? 'Hide the panel' : 'Show the panel'}
          className="ml-auto rounded p-1 text-zinc-500 hover:bg-zinc-100"
        >
          {open ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
        </button>
      </div>
      {open && result && (
        <div className="min-h-0 overflow-y-auto px-3 pb-2">
          {result.type === 'PointView' ? (
            <HorizonChart result={result} />
          ) : (
            <ResultsPanel result={result} />
          )}
        </div>
      )}
    </div>
  )
}
