import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { clock, dayLabel } from '../services/aim'
import { farthestPoint, liveHorizon, pointSummary } from '../services/answer'
import type { PointView } from '../services/api'
import { compareRows, SERIES, type Compared } from '../services/compare'
import type * as SkyModule from '../services/sky'
import type { View } from '../services/skyline'
import { requestFor, useCompareStore } from '../store/useCompareStore'
import { useMapStore, viewOfCone } from '../store/useMapStore'
import CompareChart from './CompareChart'

/** When the sun is gone behind the skyline of this spot on ``date``. */
function sunsetOf(sky: typeof SkyModule, result: PointView, view: View, date: string) {
  const [lng, lat] = result.observer
  const place = { lat, lng, elevation: result.eye_m }
  const official = sky.event('Sun', 'set', place, date)
  if (!official) return null
  const path = sky.windowPath('Sun', place, 'set', official)
  return sky.skylineCrossing(path, liveHorizon(result, view.target), 'set')?.time ?? null
}

export default function CompareDialog() {
  const picks = useCompareStore((s) => s.picks)
  const loaded = useCompareStore((s) => s.loaded)
  const close = useCompareStore((s) => s.close)
  const view = useMapStore(useShallow(viewOfCone))
  const date = useMapStore((s) => s.skyDate)
  const [sky, setSky] = useState<typeof SkyModule | null>(null)

  useEffect(() => void import('../services/sky').then(setSky, () => {}), [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  const states = picks.map((pick) => loaded[JSON.stringify(requestFor(pick))] ?? {})
  const spots: Compared[] = states.map(({ result }, i) => {
    const pathM = picks[i].pathM ?? result?.path_distance_m ?? null
    if (!result) {
      return {
        openShare: null, highestDeg: null, visibleKm2: null, farthestKm: null,
        sunset: null, sunsetText: '–', pathM,
      }
    }
    const summary = pointSummary(result, view)
    const sunset = sky && sunsetOf(sky, result, view, date)
    return {
      openShare: summary.score,
      highestDeg: summary.worst_horizon_deg,
      visibleKm2: summary.visible_km2 ?? null,
      farthestKm: farthestPoint(result, view)?.km ?? null,
      sunset: sunset?.getTime() ?? null,
      sunsetText: sunset ? clock(sunset) : '–',
      pathM,
    }
  })
  const labels = picks.map((p) => p.label)
  const cone = view.fov >= 360 ? 'all around' : `${view.azimuth}° (${view.fov}° wide)`

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2"
      onClick={(e) => e.target === e.currentTarget && close()}>
      <div role="dialog" aria-modal="true" aria-label="Compare spots"
        className="flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto rounded-lg bg-white p-4 shadow-2xl">
        <div className="flex items-start gap-2">
          <div>
            <h2 className="text-base font-semibold text-zinc-900">Compare spots</h2>
            <p className="text-xs text-zinc-500">
              All with the direction and settings as they are now: {cone}, free above{' '}
              {view.target}°. Sunset on {dayLabel(new Date(`${date}T12:00`))}.
            </p>
          </div>
          <button onClick={close} aria-label="Close the comparison" autoFocus
            className="ml-auto rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X size={16} />
          </button>
        </div>

        {states.map(({ result, error }, i) => error ? (
          <p key={i} className="text-xs font-semibold text-red-600">{labels[i]}: {error}</p>
        ) : !result && (
          <p key={i} className="text-xs text-zinc-500">{labels[i]}: calculating…</p>
        ))}

        {states.some((s) => s.result) && (
          <CompareChart horizons={states.map(({ result }) =>
            result ? liveHorizon(result, view.target) : null)} labels={labels} view={view} />
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr>
                <td />
                {labels.map((label, i) => (
                  <th key={i} scope="col" className="px-2 py-1 font-semibold text-zinc-800">
                    <span className="mr-1 inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: SERIES[i].color }} />
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {compareRows(spots).map((row) => (
                <tr key={row.label} className="border-t border-zinc-200">
                  <th scope="row" className="py-1 pr-2 font-medium text-zinc-500">{row.label}</th>
                  {row.values.map((value, i) => (
                    <td key={i} className={`px-2 py-1 ${
                      row.best.includes(i) ? 'font-bold text-emerald-700' : 'text-zinc-800'}`}>
                      {value}
                      {row.best.includes(i) && <span aria-label="best"> ★</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
