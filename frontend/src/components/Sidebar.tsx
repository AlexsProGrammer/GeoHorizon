import { useEffect, type ReactNode } from 'react'
import { Ban, Crosshair, Map as MapIcon, MapPin, Mountain, Play, X } from 'lucide-react'
import { canCalculate, currentRun, useMapStore, type SearchMode } from '../store/useMapStore'
import { isRunning } from '../services/jobTracker'
import { areaLimitError, expectedSeconds, formatDuration } from '../services/request'
import { PRESETS } from '../services/presets'
import { RANGES } from '../services/share'
import DataManager from './DataManager'
import Legend from './Legend'
import { buttonClass } from './ResultsPanel'
import SharePanel from './SharePanel'
import Slider from './Slider'

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const state = useMapStore()
  const {
    observer, searchMode, searchPolygon, gridStepM, estimatedPointCount, radiusKm, azimuth, fov,
    displaySpacingM, panoramicMode, targetAltitudeDeg, horizonKm, treeHeight, buildingHeight,
    observerHeight, terrainExaggeration, datasets, dataset, runs,
    set, setSearchMode, setDataset, calculate, cancel, reset, loadDatasets,
  } = state

  useEffect(() => {
    void loadDatasets()
  }, [loadDatasets])

  const { result, jobState } = currentRun(state)
  const running = isRunning(jobState)
  /** Progress on the tab of the other mode, whose job is otherwise not shown. */
  const tabProgress = (mode: SearchMode) =>
    mode !== searchMode && isRunning(runs[mode].jobState) && (
      <ProgressRing percent={runs[mode].progress} />
    )
  const limitError =
    searchMode === 'area' ? areaLimitError(searchPolygon, gridStepM, state.limits) : null
  const expected = limitError
    ? null
    : expectedSeconds(estimatedPointCount, panoramicMode ? 360 : fov, state.limits.rays_per_s)

  function handleCalculate() {
    onClose() // on a phone the map should be visible
    void calculate()
  }

  return (
    <aside
      className={`${
        open ? 'flex' : 'hidden'
      } absolute inset-y-0 left-0 z-30 w-80 max-w-[88vw] shrink-0 flex-col gap-5 overflow-y-auto border-r border-zinc-200 bg-white p-4 shadow-xl md:static md:flex md:shadow-none`}
    >
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-zinc-800">GeoHorizon</h1>
        <button onClick={onClose} aria-label="Close settings" className="p-1 md:hidden">
          <X size={20} />
        </button>
      </div>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-zinc-700">Analysis Mode</h2>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1">
          <button
            onClick={() => setSearchMode('point')}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
              searchMode === 'point'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <Crosshair size={15} /> Point {tabProgress('point')}
          </button>
          <button
            onClick={() => setSearchMode('area')}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
              searchMode === 'area'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <MapIcon size={15} /> Area {tabProgress('area')}
          </button>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-zinc-700">View Direction</h2>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1">
          <button
            onClick={() => set({ panoramicMode: true })}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
              panoramicMode
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            360° Panoramic
          </button>
          <button
            onClick={() => set({ panoramicMode: false })}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
              !panoramicMode
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            Directional
          </button>
        </div>
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-zinc-700">
          {searchMode === 'point' ? (
            <>
              <MapPin size={16} className="text-zinc-500" /> Observer Position
            </>
          ) : (
            <>
              <MapIcon size={16} className="text-zinc-500" /> Search Area
            </>
          )}
        </h2>
        {searchMode === 'point' ? (
          observer ? (
            <p className="text-sm text-zinc-600">
              {observer[1].toFixed(5)}, {observer[0].toFixed(5)}
            </p>
          ) : (
            <p className="text-sm text-zinc-500">Click on the map to set the observer position.</p>
          )
        ) : searchPolygon ? (
          <p className="text-sm text-zinc-600">Area ready — calculate to find the best views.</p>
        ) : (
          <p className="text-sm text-zinc-500">
            Draw a polygon on the map, then click “Finish area”.
          </p>
        )}
      </section>

      <section>
        <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-zinc-700">
          <Mountain size={16} className="text-zinc-500" /> Elevation Dataset
        </h2>
        <select
          value={dataset ?? ''}
          onChange={(e) => e.target.value && setDataset(e.target.value)}
          className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm text-zinc-800"
        >
          <option value="" disabled>
            {datasets.length ? 'Select a dataset…' : 'No datasets available'}
          </option>
          {datasets.map((d) => (
            <option key={d.filename} value={d.filename}>
              {d.filename}
              {d.role === 'far' ? ' (far)' : ''}
            </option>
          ))}
        </select>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold text-zinc-700">Goal</h2>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1">
          {(['sky', 'far'] as const).map((goal) => (
            <button
              key={goal}
              aria-pressed={state.goal === goal}
              onClick={() => set({ goal })}
              className={`rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
                state.goal === goal
                  ? 'bg-white text-emerald-700 shadow-sm'
                  : 'text-zinc-600 hover:text-zinc-900'
              }`}
            >
              {goal === 'sky' ? 'Sky / horizon' : 'Far landscape'}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          {PRESETS.map((preset) => (
            <button key={preset.label} onClick={() => set(preset.settings)} className={buttonClass}>
              {preset.label}
            </button>
          ))}
        </div>
      </section>

      {!panoramicMode && (
        <>
          <div>
            <Slider label="Azimuth" value={azimuth} unit="°" {...RANGES.azimuth}
              help="Direction of view, clockwise from true north. Drag the handle on the map to turn it."
              onChange={(v) => set({ azimuth: v })} />
            <div className="mt-1 grid grid-cols-8 gap-0.5">
              {COMPASS.map((name, i) => (
                <button key={name} aria-pressed={azimuth === i * 45}
                  onClick={() => set({ azimuth: i * 45 })}
                  className={`rounded border px-0 py-1 text-xs font-semibold ${
                    azimuth === i * 45
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                      : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                  }`}>
                  {name}
                </button>
              ))}
            </div>
          </div>
          <Slider label="Field of View" value={fov} unit="°" {...RANGES.fov}
            onChange={(v) => set({ fov: v })} />
        </>
      )}
      <Slider label="Target altitude" value={targetAltitudeDeg} unit="°" {...RANGES.targetAltitudeDeg}
        help="Height above the horizon that must be free."
        onChange={(v) => set({ targetAltitudeDeg: v })} />
      <Slider label="Landscape radius" value={radiusKm} unit="km" {...RANGES.radiusKm}
        help={searchMode === 'point'
          ? 'How far the dots show which ground you can see.'
          : 'Range for the view distance of each position.'}
        onChange={(v) => set({ radiusKm: v })} />
      <Slider label="Check distance" value={horizonKm} unit="km" {...RANGES.horizonKm}
        help="How far to look for mountains that block the horizon."
        onChange={(v) => set({ horizonKm: v })} />

      {searchMode === 'point' ? (
        <Slider label="Dot spacing (display only)" value={displaySpacingM} unit="m"
          {...RANGES.displaySpacingM} onChange={(v) => set({ displaySpacingM: v })} />
      ) : (
        <>
          <section>
            <Slider label="Grid Step" value={gridStepM} unit="m" {...RANGES.gridStepM}
              onChange={(v) => set({ gridStepM: v })} />
            {limitError && <p className="mt-1 text-xs font-semibold text-red-600">{limitError}</p>}
          </section>

          <Group title="Reachable places">
            <Check label="Skip buildings and water" checked={state.skipBuildingsWater}
              onChange={(v) => set({ skipBuildingsWater: v })} />
            <Check label="Skip dense forest" checked={state.skipDenseForest}
              onChange={(v) => set({ skipDenseForest: v })} />
            <label className="flex items-center justify-between gap-2">
              Max. distance to a path
              <select
                value={state.maxPathDistanceM ?? ''}
                onChange={(e) => set({ maxPathDistanceM: Number(e.target.value) || null })}
                className={selectClass}
              >
                <option value="">Off</option>
                {[50, 100, 250, 500].map((m) => (
                  <option key={m} value={m}>{m} m</option>
                ))}
              </select>
            </label>
            <p className="text-zinc-500">Access rights are not checked.</p>
          </Group>

          <Group title="Filter results">
            <label className="flex items-center justify-between gap-2">
              Minimum open share
              <select
                value={state.minScore ?? ''}
                onChange={(e) => set({ minScore: e.target.value ? Number(e.target.value) : null })}
                className={selectClass}
              >
                <option value="">Off</option>
                {[0.3, 0.5, 0.7, 0.9, 1].map((share) => (
                  <option key={share} value={share}>{share * 100}%</option>
                ))}
              </select>
            </label>
            <label className="flex items-center justify-between gap-2">
              No obstacle wider than
              <select
                value={state.maxBlockedDeg ?? ''}
                onChange={(e) =>
                  set({ maxBlockedDeg: e.target.value ? Number(e.target.value) : null })
                }
                className={selectClass}
              >
                <option value="">Off</option>
                {[0, 2, 5, 10, 20, 45].map((deg) => (
                  <option key={deg} value={deg}>{deg}°</option>
                ))}
              </select>
            </label>
          </Group>
        </>
      )}

      <Slider label="Default tree height" value={treeHeight} unit="m" {...RANGES.treeHeight}
        help="For forests without a known height." onChange={(v) => set({ treeHeight: v })} />
      <Slider label="Default building height" value={buildingHeight} unit="m" {...RANGES.buildingHeight}
        help="For buildings without a known height." onChange={(v) => set({ buildingHeight: v })} />
      <Slider label="Observer height" value={observerHeight} unit="m" {...RANGES.observerHeight}
        onChange={(v) => set({ observerHeight: v })} />
      <Slider label="3D terrain (display only)" value={terrainExaggeration} unit="×" min={1} max={2}
        step={0.1} onChange={(v) => set({ terrainExaggeration: v })} />

      {result && <Legend />}

      {searchMode === 'area' && searchPolygon && (
        <p className="-mb-3 text-center text-xs text-zinc-500">
          ≈ {estimatedPointCount.toLocaleString()} positions
          {expected !== null && `, about ${formatDuration(expected)}`}
        </p>
      )}
      <div className="flex gap-2">
        <button
          onClick={reset}
          className="flex flex-1 items-center justify-center gap-2 rounded-md border border-zinc-300 bg-zinc-100 px-4 py-2 text-sm font-semibold text-zinc-700 transition-colors hover:bg-zinc-200"
        >
          Reset
        </button>
        {running ? (
          <button
            onClick={() => void cancel()}
            className="flex flex-1 items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            <Ban size={16} /> Cancel
          </button>
        ) : (
          <button
            onClick={handleCalculate}
            disabled={!canCalculate(state)}
            className="flex flex-1 items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Play size={16} /> {searchMode === 'area' ? 'Search Area' : 'Calculate'}
          </button>
        )}
      </div>

      <Group title="Share and favourites">
        <SharePanel />
      </Group>
      <Group title="Data">
        <DataManager />
      </Group>
    </aside>
  )
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const selectClass = 'rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800'

function ProgressRing({ percent }: { percent: number }) {
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={`Calculating, ${percent}%`}
      className="h-4 w-4 -rotate-90 text-emerald-600">
      <circle cx="8" cy="8" r="6" fill="none" stroke="#d4d4d8" strokeWidth="2.5" />
      {/* At least a small arc, so that a job that has just started shows too. */}
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2.5"
        pathLength={100} strokeDasharray={`${Math.max(8, percent)} 100`} />
    </svg>
  )
}

/** A section that starts closed. */
function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-zinc-200 p-2">
      <summary className="cursor-pointer text-sm font-semibold text-zinc-700">{title}</summary>
      <div className="mt-2 flex flex-col gap-2 text-xs text-zinc-800">{children}</div>
    </details>
  )
}

function Check({ label, checked, onChange }: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-emerald-600" />
      {label}
    </label>
  )
}
