import { GROUND, GROUND_STYLES, TREETOP_PATTERN } from '../services/ground'
import { BORDERS, NIGHT_STEPS, PALETTES, type FarMeasure, type PaletteName } from '../services/heatmap'
import { currentRun, useMapStore } from '../store/useMapStore'
import { Check, selectClass } from './sidebar/controls'
import { GOAL_LABELS, QUALITY, QUALITY_KEYS, type QualityKey } from '../services/quality'

const POINT_LABELS: Record<QualityKey, string> = {
  green: 'Visible ground / open horizon',
  yellow: 'Barely visible / tight',
  red: 'Hidden ground / blocked horizon',
  grey: 'Not enough data',
}

// Sizes follow the dots on the map, so the colour is not the only difference.
const SWATCH: Record<QualityKey, string> = {
  green: 'h-4 w-4 border border-green-900',
  yellow: 'h-3.5 w-3.5 border-2 border-white ring-1 ring-black/20',
  red: 'h-3 w-3 border-2 border-gray-900',
  grey: 'h-2.5 w-2.5 border border-gray-600',
}

const treetop = GROUND_STYLES[GROUND.treetop].colour
const TREETOP_SWATCH =
  `repeating-linear-gradient(45deg, ${treetop} 0 3px, ${TREETOP_PATTERN} 3px 4px)`

/** The colour steps of the heatmap, and how it is drawn. */
function HeatmapLegend() {
  const goal = useMapStore((s) => s.goal)
  const palette = useMapStore((s) => s.palette)
  const compare = useMapStore((s) => s.compare)
  const opacity = useMapStore((s) => s.heatOpacity)
  const measure = useMapStore((s) => s.farMeasure)
  const positions = useMapStore((s) => s.showPositions)
  const red = useMapStore((s) => s.night === 'red')
  const set = useMapStore((s) => s.set)
  const what = goal === 'sky'
    ? 'Open share of the view'
    : measure === 'area'
      ? 'Visible area; 100% is the best position of this result'
      : 'Average farthest view; 100% is the landscape radius'

  return (
    <div className="mb-3 flex flex-col gap-2 text-xs text-zinc-700">
      <p>{what}</p>
      <div>
        <div className="flex h-3 overflow-hidden rounded" aria-hidden="true">
          {(red ? NIGHT_STEPS : PALETTES[palette]).map((colour) => (
            <span key={colour} className="flex-1" style={{ backgroundColor: colour }} />
          ))}
        </div>
        <div className="flex text-[10px] text-zinc-500">
          {BORDERS.map((border) => (
            <span key={border} className="flex-1">
              {compare ? '' : `${Math.round(border * 100)}%`}
            </span>
          ))}
        </div>
        {compare && (
          <p className="text-[10px] text-amber-700">From the worst to the best of this result.</p>
        )}
      </div>
      {goal === 'far' && (
        <label className="flex items-center justify-between gap-2">
          Colour by
          <select value={measure} className={selectClass}
            onChange={(e) => set({ farMeasure: e.target.value as FarMeasure })}>
            <option value="distance">Farthest view</option>
            <option value="area">Visible area</option>
          </select>
        </label>
      )}
      {red && <p>In red mode, brighter is better.</p>}
      <label className={`flex items-center justify-between gap-2 ${red ? 'hidden' : ''}`}>
        Colours
        <select value={palette} className={selectClass}
          onChange={(e) => set({ palette: e.target.value as PaletteName })}>
          <option value="standard">Red to green</option>
          <option value="safe">Blue to yellow (colour-blind)</option>
        </select>
      </label>
      <label className="flex items-center justify-between gap-2">
        Heatmap opacity
        <input type="range" min={0.1} max={1} step={0.05} value={opacity}
          onChange={(e) => set({ heatOpacity: Number(e.target.value) })}
          className="w-32 accent-emerald-600" />
      </label>
      <Check label="Compare within this area" checked={compare}
        onChange={(v) => set({ compare: v })} />
      <Check label="Show positions" checked={positions}
        onChange={(v) => set({ showPositions: v })} />
    </div>
  )
}

export default function Legend() {
  const searchMode = useMapStore((s) => s.searchMode)
  const visibility = useMapStore((s) => s.legendVisibility)
  const goal = useMapStore((s) => s.goal)
  const toggle = useMapStore((s) => s.toggleQuality)
  const heatmap = useMapStore(
    (s) => s.searchMode === 'area' && currentRun(s).result?.type === 'FeatureCollection',
  )

  return (
    <section className="rounded-lg border border-zinc-200 bg-zinc-50 p-3">
      <h2 className="mb-2 text-sm font-semibold text-zinc-700">
        Legend: {searchMode === 'point' ? 'visible ground and horizon arc' : goal === 'far' ? 'view distance' : 'open directions'}
      </h2>
      {heatmap && <HeatmapLegend />}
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
        {searchMode === 'point' && (
          <p className="flex items-center gap-2.5 pl-6 text-sm text-zinc-800">
            <span aria-hidden="true" className="h-4 w-4 shrink-0 border border-green-900"
              style={{ background: TREETOP_SWATCH }} />
            <span>You see the treetops or roof, not the ground</span>
          </p>
        )}
      </div>
    </section>
  )
}
