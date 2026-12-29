import { Fragment, useEffect, useMemo } from 'react'
import { useMapStore } from '../store/useMapStore'
import type { ViewSummary } from '../services/api'
import { download, areaSpots, toGeoJson, toGpx, type ExportSpot } from '../services/export'
import { explainBadResult, hasFewGreen } from '../services/explain'
import type { FarMeasure } from '../services/heatmap'
import { QUALITY, qualityOfScore, type Goal } from '../services/quality'
import { useRankedArea } from '../hooks/useLiveArea'
import { useIsPhone } from '../hooks/useMediaQuery'
import { goalScore, reachesGreen, treeHeightRange } from '../services/spots'
import { CompareCheck } from './CompareButton'
import MapLink from './MapLink'
import PositionCard from './PositionCard'
import { Group, selectClass } from './sidebar/controls'

const SKIP_LABELS: Record<string, string> = {
  buildings: 'on buildings',
  water: 'on water',
  forest: 'in dense forest',
  path: 'too far from a path',
}

export const buttonClass =
  'rounded border border-zinc-300 bg-white px-2 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100'

const valueText = (p: ViewSummary, score: number | null, goal: Goal, measure: FarMeasure) =>
  goal === 'far'
    ? measure === 'area'
      ? `${(p.visible_km2 ?? 0).toFixed(1)} km²`
      : `${p.view_distance_km.toFixed(1)} km`
    : score === null
      ? '–'
      : `${Math.round(score * 100)}%`

/** The columns of the table, and the lines of a card. */
const details = (p: ViewSummary): [string, string][] => [
  ['Height', p.ground_m === null ? '–' : `${Math.round(p.ground_m)} m`],
  [
    'Worst direction',
    p.worst_azimuth === null
      ? '–'
      : `${Math.round(p.worst_azimuth) % 360}°, ${p.worst_horizon_deg?.toFixed(1)}° high`,
  ],
  ['Checked', `${p.checked_km.toFixed(1)} km`],
  ['Path', typeof p.path_distance_m === 'number' ? `${p.path_distance_m} m` : '–'],
]

function Score({ p, score, goal, measure }: {
  p: ViewSummary
  score: number | null
  goal: Goal
  measure: FarMeasure
}) {
  // The range is one of open shares, so it says nothing about a far view.
  const range = goal === 'sky' ? treeHeightRange(p) : null
  return (
    <span>
      <span className="mr-1 inline-block h-2 w-2 rounded-full"
        style={{ backgroundColor: QUALITY[qualityOfScore(score)].color }} />
      {range ?? valueText(p, score, goal, measure)}
      {range && (
        <span className="block text-[10px] font-normal text-amber-700">depends on tree height</span>
      )}
    </span>
  )
}

function Filters() {
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const set = useMapStore((s) => s.set)

  return (
    <Group title="Filter results">
      <label className="flex max-w-xs items-center justify-between gap-2">
        Minimum open share
        <select value={minScore ?? ''} className={selectClass}
          onChange={(e) => set({ minScore: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Off</option>
          {[0.3, 0.5, 0.7, 0.9, 1].map((share) => (
            <option key={share} value={share}>{share * 100}%</option>
          ))}
        </select>
      </label>
      <label className="flex max-w-xs items-center justify-between gap-2">
        No obstacle wider than
        <select value={maxBlockedDeg ?? ''} className={selectClass}
          onChange={(e) => set({ maxBlockedDeg: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Off</option>
          {[0, 2, 5, 10, 20, 45].map((deg) => (
            <option key={deg} value={deg}>{deg}°</option>
          ))}
        </select>
      </label>
    </Group>
  )
}

const pickOf = (spot: ExportSpot) => ({
  label: spot.name, lng: spot.lng, lat: spot.lat, pathM: spot.properties.path_distance_m,
})

/** A spot this open or less is only the least blocked one. */
const isWeak = (score: number | null, goal: Goal) =>
  goal === 'sky' && score !== null && score < QUALITY.yellow.min

/** The selected position and the ranked list of an area result. */
export default function ResultsPanel() {
  const highlight = useMapStore((s) => s.highlight)
  const selected = useMapStore((s) => s.selected)
  const layerError = useMapStore((s) => s.runs.area.layerError)
  const { setHighlight, focusOn, checkSpot, select, loadLayers } = useMapStore.getState()
  const { result, layers, view, pending, asked, ranked, goal, measure } = useRankedArea()
  const phone = useIsPhone()

  const bad = result !== null && !pending && goal === 'sky' && hasFewGreen(result)
  useEffect(() => {
    if (bad) void loadLayers(['kind', 'blocker'])
  }, [bad, result?.meta])
  const explanation = useMemo(
    () => (bad ? explainBadResult(result!, layers, view) : null),
    [bad, result, layers, view],
  )

  if (!result) return null
  const radiusKm = result.meta.settings.radius_km
  const spots = areaSpots(result, ranked)
  const scores = spots.map((s) => goalScore(s.properties, goal, radiusKm))
  const weak = spots.length > 0 && isWeak(scores[0], goal)
  const skipped = Object.entries(result.meta.skipped ?? {})
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${count.toLocaleString()} ${SKIP_LABELS[reason] ?? reason}`)
  const show = (index: number, at: [number, number]) => {
    select(index)
    focusOn(at)
  }

  return (
    <div className="flex flex-col gap-2">
      {selected !== null && (
        <PositionCard result={result} index={selected} layers={layers} view={view} />
      )}
      {explanation && <p className="text-xs font-semibold text-amber-700">{explanation}</p>}
      {pending && !layerError && (
        <p className="text-xs text-zinc-500">Loading the other directions…</p>
      )}
      {layerError && (
        <p className="text-xs font-semibold text-red-600">
          The skylines could not be loaded ({layerError}). Calculate again.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`text-sm font-semibold ${weak ? 'text-zinc-500' : 'text-zinc-800'}`}>
          {weak ? 'Least blocked spots' : 'Best spots'}{' '}
          {goal === 'far' ? 'for a far view' : 'for open sky'}
        </h2>
        {spots.length > 0 && (
          <span className="ml-auto mr-8 flex gap-1 max-md:mr-0">
            <button
              className={buttonClass}
              onClick={() =>
                download('geohorizon-spots.gpx', 'application/gpx+xml', toGpx(spots, goal, radiusKm))
              }
            >
              GPX
            </button>
            <button
              className={buttonClass}
              onClick={() =>
                download('geohorizon-spots.geojson', 'application/geo+json', toGeoJson(spots))
              }
            >
              GeoJSON
            </button>
          </span>
        )}
      </div>

      <Filters />
      {view.fov < 20 && (
        <p className="text-xs text-amber-700">Rough for narrow views, check the spot.</p>
      )}

      {!spots.length ? (
        <p className="text-xs text-zinc-600">
          No spot qualifies. Try a larger area, fewer filters or a higher “Free above”.
        </p>
      ) : (
        !explanation && !reachesGreen(scores) && (
          <p className="text-xs font-semibold text-amber-700">
            No spot reaches {QUALITY.green.min * 100}%. Try a larger area or a higher “Free above”.
          </p>
        )
      )}

      {spots.length > 0 &&
        (phone ? (
          <ol className="flex flex-col gap-2">
            {spots.map((spot, rank) => (
              <li key={ranked[rank]}
                className={`rounded-lg border border-zinc-200 p-2 text-xs ${
                  isWeak(scores[rank], goal) ? 'text-zinc-500' : ''
                }`}>
                <span className="flex items-center gap-2">
                <CompareCheck label={`Compare spot ${rank + 1}`} pick={pickOf(spot)} />
                <button onClick={() => show(ranked[rank], [spot.lng, spot.lat])}
                  className="flex w-full items-center gap-2 text-left font-semibold">
                  <span>{rank + 1}.</span>
                  <Score p={spot.properties} score={scores[rank]} goal={goal} measure={measure} />
                  <span className="ml-auto text-emerald-700 underline">Show on map</span>
                </button>
                </span>
                <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3 text-zinc-600">
                  {details(spot.properties).map(([label, value]) => (
                    <Fragment key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </Fragment>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2">
                  <button className={buttonClass}
                    onClick={() => void checkSpot(spot.lng, spot.lat)}>
                    Check this spot
                  </button>
                  <MapLink position={[spot.lng, spot.lat]} className="flex items-center" />
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-zinc-500">
                <tr>
                  <th className="py-1 pr-2 font-medium"><span className="sr-only">Compare</span></th>
                  <th className="py-1 pr-2 font-medium">#</th>
                  <th className="pr-2 font-medium">{goal === 'far' ? 'View' : 'Open'}</th>
                  {details(spots[0].properties).map(([label]) => (
                    <th key={label} className="pr-2 font-medium">{label}</th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {spots.map((spot, rank) => {
                  const index = ranked[rank]
                  return (
                    <tr
                      key={index}
                      onMouseEnter={() => setHighlight(index)}
                      onMouseLeave={() => setHighlight(null)}
                      onClick={() => show(index, [spot.lng, spot.lat])}
                      className={`cursor-pointer border-t border-zinc-100 ${
                        highlight === index ? 'bg-emerald-50' : ''
                      } ${isWeak(scores[rank], goal) ? 'text-zinc-500' : ''}`}
                    >
                      <td className="py-1 pr-2" onClick={(e) => e.stopPropagation()}>
                        <CompareCheck label={`Compare spot ${rank + 1}`} pick={pickOf(spot)} />
                      </td>
                      <td className="py-1 pr-2">
                        <button
                          aria-label={`Show spot ${rank + 1} on the map`}
                          onFocus={() => setHighlight(index)}
                          onBlur={() => setHighlight(null)}
                          className="font-semibold underline"
                        >
                          {rank + 1}
                        </button>
                      </td>
                      <td className="whitespace-nowrap pr-2">
                        <Score p={spot.properties} score={scores[rank]} goal={goal} measure={measure} />
                      </td>
                      {details(spot.properties).map(([label, value]) => (
                        <td key={label} className="whitespace-nowrap pr-2">{value}</td>
                      ))}
                      <td className="whitespace-nowrap text-right">
                        <button
                          className={buttonClass}
                          onClick={(e) => {
                            e.stopPropagation()
                            void checkSpot(spot.lng, spot.lat)
                          }}
                        >
                          Check this spot
                        </button>
                        <MapLink position={[spot.lng, spot.lat]} className="ml-1"
                          onClick={(e) => e.stopPropagation()} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}

      <p className="text-xs text-zinc-500">
        {skipped.length > 0 && `Skipped: ${skipped.join(', ')}. `}
        Access rights are not checked.
        {goal === 'sky' && spots.some((s) => s.properties.score !== null && !s.properties.score_range) &&
          (asked
            ? ' With filters, not every spot is checked for how much the tree height matters.'
            : ' Calculate again to check how much the tree height matters in this view.')}
      </p>
    </div>
  )
}
