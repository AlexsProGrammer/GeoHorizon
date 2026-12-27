import { useEffect } from 'react'
import { Ban, Crosshair, Map as MapIcon, MapPin, Mountain, Play, X } from 'lucide-react'
import { canCalculate, useMapStore } from '../store/useMapStore'
import { isRunning } from '../services/jobTracker'
import { areaLimitError } from '../services/request'
import Legend from './Legend'

export default function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const state = useMapStore()
  const {
    observer, searchMode, searchPolygon, gridStepM, estimatedPointCount, radiusKm, azimuth, fov,
    displaySpacingM, panoramicMode, targetAltitudeDeg, horizonKm, treeHeight, buildingHeight,
    observerHeight, terrainExaggeration, datasets, dataset, result, jobState,
    set, setSearchMode, setDataset, calculate, cancel, reset, loadDatasets,
  } = state

  useEffect(() => {
    void loadDatasets()
  }, [loadDatasets])

  const running = isRunning(jobState)
  const limitError =
    searchMode === 'area' ? areaLimitError(searchPolygon, gridStepM, state.limits) : null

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
            <Crosshair size={15} /> Point
          </button>
          <button
            onClick={() => setSearchMode('area')}
            className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
              searchMode === 'area'
                ? 'bg-white text-emerald-700 shadow-sm'
                : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            <MapIcon size={15} /> Area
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

      {!panoramicMode && (
        <>
          <Slider label="Azimuth" value={azimuth} display={`${azimuth}°`} min={0} max={359} step={1}
            help="Direction of view, clockwise from true north."
            onChange={(v) => set({ azimuth: v })} />
          <Slider label="Field of View" value={fov} display={`${fov}°`} min={10} max={355} step={5}
            onChange={(v) => set({ fov: v })} />
        </>
      )}
      <Slider label="Target altitude" value={targetAltitudeDeg} display={`${targetAltitudeDeg}°`}
        min={0} max={45} step={0.5} help="Height above the horizon that must be free."
        onChange={(v) => set({ targetAltitudeDeg: v })} />
      <Slider label="Landscape radius" value={radiusKm} display={`${radiusKm} km`} min={1} max={50} step={1}
        help={searchMode === 'point'
          ? 'How far the dots show which ground you can see.'
          : 'Range for the view distance of each position.'}
        onChange={(v) => set({ radiusKm: v })} />
      <Slider label="Check distance" value={horizonKm} display={`${horizonKm} km`} min={5} max={200} step={5}
        help="How far to look for mountains that block the horizon."
        onChange={(v) => set({ horizonKm: v })} />

      {searchMode === 'point' ? (
        <Slider label="Dot spacing (display only)" value={displaySpacingM} display={`${displaySpacingM} m`}
          min={10} max={500} step={10} onChange={(v) => set({ displaySpacingM: v })} />
      ) : (
        <section>
          <Slider label="Grid Step" value={gridStepM} display={`${gridStepM} m`} min={10} max={500} step={10}
            onChange={(v) => set({ gridStepM: v })} />
          <p className="mt-1 text-xs text-zinc-500">
            ≈ {estimatedPointCount.toLocaleString()} positions
          </p>
          {limitError && <p className="mt-1 text-xs font-semibold text-red-600">{limitError}</p>}
        </section>
      )}

      <Slider label="Default tree height" value={treeHeight} display={`${treeHeight} m`} min={0} max={100} step={1}
        help="For forests without a known height." onChange={(v) => set({ treeHeight: v })} />
      <Slider label="Default building height" value={buildingHeight} display={`${buildingHeight} m`} min={0} max={100} step={1}
        help="For buildings without a known height." onChange={(v) => set({ buildingHeight: v })} />

      <section>
        <label className="mb-1 flex items-center justify-between text-sm font-semibold text-zinc-700">
          <span>Observer Height</span>
          <span className="font-normal text-zinc-500">{observerHeight} m</span>
        </label>
        <input
          type="number"
          value={observerHeight}
          min={0}
          max={500}
          step={0.1}
          onChange={(e) => set({ observerHeight: Math.min(500, Math.max(0, Number(e.target.value))) })}
          className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm text-zinc-800"
        />
      </section>

      <Slider label="3D terrain (display only)" value={terrainExaggeration}
        display={`${terrainExaggeration.toFixed(1)}×`} min={1} max={2} step={0.1}
        onChange={(v) => set({ terrainExaggeration: v })} />

      {result && <Legend />}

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
    </aside>
  )
}

function Slider({
  label,
  value,
  display,
  min,
  max,
  step,
  help,
  onChange,
}: {
  label: string
  value: number
  display: string
  min: number
  max: number
  step: number
  help?: string
  onChange: (v: number) => void
}) {
  return (
    <section>
      <label className="block">
        <span className="mb-1 flex items-center justify-between text-sm font-semibold text-zinc-700">
          <span>{label}</span>
          <span className="font-normal text-zinc-500">{display}</span>
        </span>
        <input
          type="range"
          value={value}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full accent-emerald-600"
        />
      </label>
      {help && <p className="text-xs text-zinc-500">{help}</p>}
    </section>
  )
}
