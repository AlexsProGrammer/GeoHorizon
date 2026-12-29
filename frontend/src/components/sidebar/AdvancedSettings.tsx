import { useShallow } from 'zustand/react/shallow'
import { useMapStore } from '../../store/useMapStore'
import { advancedChanged, advancedDefaults } from '../../services/defaults'
import { RANGES, type NumberSetting } from '../../services/share'
import Slider from '../Slider'
import { Check, Group, selectClass } from './controls'

export default function AdvancedSettings() {
  const s = useMapStore(
    useShallow((s) => ({
      searchMode: s.searchMode, horizonKm: s.horizonKm, radiusKm: s.radiusKm,
      gridStepM: s.gridStepM,
      skipBuildingsWater: s.skipBuildingsWater, skipDenseForest: s.skipDenseForest,
      maxPathDistanceM: s.maxPathDistanceM, treeHeight: s.treeHeight,
      buildingHeight: s.buildingHeight, observerHeight: s.observerHeight,
      terrainExaggeration: s.terrainExaggeration, hillShading: s.hillShading,
      datasets: s.datasets, dataset: s.dataset, set: s.set, setDataset: s.setDataset,
    })),
  )
  const changed = useMapStore((state) => advancedChanged(state))
  const area = s.searchMode !== 'point'
  // A target sets the distances itself, and no ground is drawn.
  const sight = s.searchMode === 'sight'

  const slider = (name: NumberSetting & keyof typeof s, label: string, unit: string, help?: string) => (
    <Slider label={label} value={s[name] as number} unit={unit} {...RANGES[name]} help={help}
      onChange={(value) => s.set({ [name]: value })} />
  )

  return (
    <Group title={
      <>
        Advanced
        {changed && (
          <span role="img" aria-label="changed"
            className="ml-1.5 inline-block h-2 w-2 rounded-full bg-emerald-600" />
        )}
      </>
    }>
      <div className="flex flex-col gap-4">
        {changed && (
          <button onClick={() => s.set(advancedDefaults())}
            className="self-start font-semibold text-emerald-700 underline">
            Reset to default
          </button>
        )}
        {!sight && slider('horizonKm', 'How far to look for mountains', 'km')}
        {!sight && slider('radiusKm', 'How far to show the ground', 'km', area
          ? 'Range for the view distance of each position.'
          : 'How far the map shows which ground you can see.')}
        {area && slider('gridStepM', 'Distance between positions', 'm')}
        {area && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold text-zinc-700">Reachable places</legend>
            <Check label="Skip buildings and water" checked={s.skipBuildingsWater}
              onChange={(v) => s.set({ skipBuildingsWater: v })} />
            <Check label="Skip dense forest" checked={s.skipDenseForest}
              onChange={(v) => s.set({ skipDenseForest: v })} />
            <label className="flex items-center justify-between gap-2">
              Max. distance to a path
              <select value={s.maxPathDistanceM ?? ''} className={selectClass}
                onChange={(e) => s.set({ maxPathDistanceM: Number(e.target.value) || null })}>
                <option value="">Off</option>
                {[50, 100, 250, 500].map((m) => (
                  <option key={m} value={m}>{m} m</option>
                ))}
              </select>
            </label>
            <p className="text-zinc-500">Access rights are not checked.</p>
          </fieldset>
        )}
        {slider('treeHeight', 'Default tree height', 'm', 'For forests without a known height.')}
        {slider('buildingHeight', 'Default building height', 'm',
          'For buildings without a known height.')}
        {slider('observerHeight', 'Observer height', 'm')}
        <Slider label="3D terrain (display only)" value={s.terrainExaggeration} unit="×" min={1}
          max={2} step={0.1} onChange={(v) => s.set({ terrainExaggeration: v })} />
        <Check label="Hill shading" checked={s.hillShading}
          onChange={(v) => s.set({ hillShading: v })} />
        {s.datasets.length > 1 && (
          <label className="flex flex-col gap-1 text-sm font-semibold text-zinc-700">
            Elevation dataset
            <select value={s.dataset ?? ''}
              onChange={(e) => e.target.value && s.setDataset(e.target.value)}
              className="w-full rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm font-normal text-zinc-800">
              {s.datasets.map((d) => (
                <option key={d.filename} value={d.filename}>
                  {d.filename}
                  {d.role === 'far' ? ' (far)' : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </Group>
  )
}
