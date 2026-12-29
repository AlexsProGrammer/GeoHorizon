import { bearingDeg } from '../services/geometry'
import type { SightResult } from '../services/api'
import { cellCentre, SIGHT_LEGEND, sightCounts, sightText } from '../services/sight'
import { useMapStore } from '../store/useMapStore'
import CompareButton from './CompareButton'
import MapLink from './MapLink'
import { buttonClass } from './ResultsPanel'

/** From where the target is seen: in numbers, the legend and the picked position. */
export default function SightPanel({ result }: { result: SightResult }) {
  const selected = useMapStore((s) => s.sightSelected)
  const name = useMapStore((s) => s.sightTarget?.name)
  const { checkSpot, selectSight } = useMapStore.getState()
  const [visible, barely, hidden, unknown] = sightCounts(result)
  const at = selected !== null && selected < result.cells.length
    ? cellCentre(result.meta.grid, result.cells[selected])
    : null
  const towards = at && Math.round(bearingDeg(at, [result.target.lng, result.target.lat])) % 360

  return (
    <section aria-label="Where the target is seen" className="flex flex-col gap-2 text-xs text-zinc-700">
      <h2 className="text-sm font-semibold text-zinc-800 md:pr-8">
        {(visible + barely).toLocaleString()} of {result.meta.count.toLocaleString()} positions see{' '}
        {name ?? 'the target'}
      </h2>
      <p>
        {visible.toLocaleString()} clearly, {barely.toLocaleString()} barely,{' '}
        {hidden.toLocaleString()} not, {unknown.toLocaleString()} unknown. Target{' '}
        {Math.round(result.target.ground_m)} m
        {result.target.height_m > 0 && ` plus ${result.target.height_m} m`}.
      </p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {SIGHT_LEGEND.map(({ color, label }) => (
          <li key={label} className="flex items-center gap-1">
            <span className="h-2.5 w-2.5" style={{ backgroundColor: color }} /> {label}
          </li>
        ))}
      </ul>
      {at === null ? (
        <p className="text-zinc-500">Click a position on the map for details.</p>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50/40 p-2">
          <p className="text-sm font-semibold text-zinc-800">
            {sightText(result.states[selected!], result.missed_m[selected!])}
          </p>
          <p>{at[1].toFixed(5)}, {at[0].toFixed(5)}, the target lies towards {towards}°.</p>
          <div className="flex flex-wrap gap-2">
            <button className={buttonClass}
              onClick={() => void checkSpot(at[0], at[1], towards!)}>
              Check this spot
            </button>
            <CompareButton pick={{ label: `Spot ${selected! + 1}`, lng: at[0], lat: at[1] }} />
            <MapLink position={at} className="flex items-center" />
            <button className={buttonClass} onClick={() => selectSight(null)}>Close</button>
          </div>
        </div>
      )}
    </section>
  )
}
