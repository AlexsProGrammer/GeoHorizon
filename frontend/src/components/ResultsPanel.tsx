import { useMemo } from 'react'
import { useMapStore } from '../store/useMapStore'
import type { AreaResult } from '../services/api'
import { download, areaSpots, toGeoJson, toGpx } from '../services/export'
import { QUALITY, qualityOfScore } from '../services/quality'
import { geoUri } from '../services/share'
import { goalScore, rankSpots, reachesGreen } from '../services/spots'

const SKIP_LABELS: Record<string, string> = {
  buildings: 'on buildings',
  water: 'on water',
  forest: 'in dense forest',
  path: 'too far from a path',
}

export const buttonClass =
  'rounded border border-zinc-300 bg-white px-2 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-100'

/** The ranked list of an area result. */
export default function ResultsPanel({ result }: { result: AreaResult }) {
  const goal = useMapStore((s) => s.goal)
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const highlight = useMapStore((s) => s.highlight)
  const { setHighlight, focusOn, checkSpot } = useMapStore.getState()
  const radiusKm = result.meta.settings.radius_km

  const ranked = useMemo(
    () => rankSpots(result, goal, { minScore, maxBlockedDeg }),
    [result, goal, minScore, maxBlockedDeg],
  )
  const spots = areaSpots(result, ranked)
  const scores = spots.map((s) => goalScore(s.properties, goal, radiusKm))
  const skipped = Object.entries(result.meta.skipped ?? {})
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${count.toLocaleString()} ${SKIP_LABELS[reason] ?? reason}`)

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-zinc-800">
          Best spots {goal === 'far' ? 'for a far view' : 'for open sky'}
        </h2>
        {spots.length > 0 && (
          <span className="ml-auto flex gap-1">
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

      {!spots.length ? (
        <p className="text-xs text-zinc-600">
          No spot qualifies. Try a larger area, fewer filters or a higher target altitude.
        </p>
      ) : (
        !reachesGreen(scores) && (
          <p className="text-xs font-semibold text-amber-700">
            No spot reaches {QUALITY.green.min * 100}%. Try a larger area or a higher target altitude.
          </p>
        )
      )}

      {spots.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-zinc-500">
              <tr>
                <th className="py-1 pr-2 font-medium">#</th>
                <th className="pr-2 font-medium">{goal === 'far' ? 'View' : 'Open'}</th>
                <th className="pr-2 font-medium">Height</th>
                <th className="pr-2 font-medium">Worst direction</th>
                <th className="pr-2 font-medium">Checked</th>
                <th className="pr-2 font-medium">Path</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {spots.map((spot, rank) => {
                const index = ranked[rank]
                const p = spot.properties
                const score = scores[rank]
                return (
                  <tr
                    key={index}
                    onMouseEnter={() => setHighlight(index)}
                    onMouseLeave={() => setHighlight(null)}
                    onClick={() => focusOn([spot.lng, spot.lat])}
                    className={`cursor-pointer border-t border-zinc-100 ${
                      highlight === index ? 'bg-emerald-50' : ''
                    }`}
                  >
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
                      <span
                        className="mr-1 inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: QUALITY[qualityOfScore(score)].color }}
                      />
                      {goal === 'far'
                        ? `${p.view_distance_km.toFixed(1)} km`
                        : score === null
                          ? '–'
                          : `${Math.round(score * 100)}%`}
                    </td>
                    <td className="whitespace-nowrap pr-2">
                      {p.ground_m === null ? '–' : `${Math.round(p.ground_m)} m`}
                    </td>
                    <td className="whitespace-nowrap pr-2">
                      {p.worst_azimuth === null
                        ? '–'
                        : `${Math.round(p.worst_azimuth) % 360}°, ${p.worst_horizon_deg?.toFixed(1)}° high`}
                    </td>
                    <td className="whitespace-nowrap pr-2">{p.checked_km.toFixed(1)} km</td>
                    <td className="whitespace-nowrap pr-2">
                      {typeof p.path_distance_m === 'number' ? `${p.path_distance_m} m` : '–'}
                    </td>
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
                      <a
                        href={geoUri([spot.lng, spot.lat])}
                        onClick={(e) => e.stopPropagation()}
                        className={`${buttonClass} ml-1`}
                      >
                        Open in maps
                      </a>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-zinc-500">
        {skipped.length > 0 && `Skipped: ${skipped.join(', ')}. `}
        Access rights are not checked.
      </p>
    </div>
  )
}
