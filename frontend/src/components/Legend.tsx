import { useMapStore } from '../store/useMapStore'
import { GOAL_LABELS, QUALITY, QUALITY_KEYS, type QualityKey } from '../services/quality'

const POINT_LABELS: Record<QualityKey, string> = {
  green: 'Visible / open horizon',
  yellow: 'Barely visible / tight',
  red: 'Hidden / blocked horizon',
  grey: 'Not enough data',
}

// Sizes follow the dots on the map, so the colour is not the only difference.
const SWATCH: Record<QualityKey, string> = {
  green: 'h-4 w-4 border border-green-900',
  yellow: 'h-3.5 w-3.5 border-2 border-white ring-1 ring-black/20',
  red: 'h-3 w-3 border-2 border-gray-900',
  grey: 'h-2.5 w-2.5 border border-gray-600',
}

export default function Legend() {
  const searchMode = useMapStore((s) => s.searchMode)
  const visibility = useMapStore((s) => s.legendVisibility)
  const goal = useMapStore((s) => s.goal)
  const toggle = useMapStore((s) => s.toggleQuality)

  return (
    <section className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
      <h2 className="mb-2 text-sm font-semibold text-zinc-700">
        Legend: {searchMode === 'point' ? 'dots and horizon arc' : goal === 'far' ? 'view distance' : 'open directions'}
      </h2>
      <div className="flex flex-col gap-1.5">
        {QUALITY_KEYS.map((key) => (
          <label key={key} className="flex cursor-pointer items-center gap-2.5 text-sm text-zinc-800">
            <input
              type="checkbox"
              checked={visibility[key]}
              onChange={() => toggle(key)}
              className="h-4 w-4 accent-emerald-600"
            />
            <span className="flex w-4 justify-center">
              <span
                className={`shrink-0 rounded-full ${SWATCH[key]}`}
                style={{ backgroundColor: QUALITY[key].color, opacity: visibility[key] ? 1 : 0.25 }}
              />
            </span>
            <span className={visibility[key] ? '' : 'text-zinc-400'}>
              {searchMode === 'point' ? POINT_LABELS[key] : GOAL_LABELS[goal][key]}
            </span>
          </label>
        ))}
      </div>
    </section>
  )
}
