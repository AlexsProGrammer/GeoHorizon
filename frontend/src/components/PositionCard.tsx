import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { AreaResult, ViewSummary } from '../services/api'
import { coneFor, widestOpenSection } from '../services/openSection'
import { QUALITY, qualityOfScore } from '../services/quality'
import { angleOf, RAYS, STEP_DEG, viewRays, type Layers, type View } from '../services/skyline'
import { treeHeightRange } from '../services/spots'
import { useMapStore } from '../store/useMapStore'
import CompareButton from './CompareButton'
import MapLink from './MapLink'
import MiniSkyline from './MiniSkyline'
import { buttonClass } from './ResultsPanel'

const KINDS = ['nothing', 'terrain', 'forest or trees', 'a building']
const percent = (share: number) => Math.round(share * 100)

export function scoreText(p: ViewSummary): string {
  if (p.ground_m === null) return 'Not enough data'
  const range = treeHeightRange(p)
  if (range) return `${range} open, depends on tree height`
  if (p.score !== null) return `${percent(p.score)}% open`
  if (p.score_min === undefined || p.score_max === undefined) return 'Not enough data'
  return `${percent(p.score_min)}–${percent(p.score_max)}% open, not enough data`
}

/** The highest point inside the cone. */
function highest(layers: Layers, position: number, view: View): string {
  const { angle, blocker, kind } = layers
  if (!angle || !blocker || !kind) return '…'
  let worst: number | null = null
  for (const ray of viewRays(view)) {
    const at = position * RAYS + ray
    if (!Number.isNaN(angleOf(angle[at])) && (worst === null || angleOf(angle[at]) > angleOf(angle[worst]))) {
      worst = at
    }
  }
  if (worst === null) return '–'
  const metres = blocker[worst] * 10
  const distance = metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`
  const azimuth = (worst - position * RAYS) * STEP_DEG
  return `${angleOf(angle[worst]).toFixed(1)}° at ${azimuth}°, ${distance} away (${KINDS[kind[worst]]})`
}

/** Why a position is good or bad. */
export default function PositionCard({ result, index, layers, view }: {
  result: AreaResult
  index: number
  layers: Layers
  view: View
}) {
  const layerError = useMapStore((s) => s.runs.area.layerError)
  const { select, checkSpot, set, loadLayers } = useMapStore.getState()
  const [direction, setDirection] = useState<string | null>(null)
  const feature = result.features[index]

  useEffect(() => {
    setDirection(null)
    void loadLayers()
  }, [result.meta, index])

  if (!feature) return null
  const p = feature.properties
  const [lng, lat] = feature.geometry.coordinates as [number, number]
  const target = view.target

  function bestDirection() {
    const section = widestOpenSection(layers.angle!, index, target)
    if (!section) return setDirection(`No direction is free above ${target}°.`)
    if (section.width >= 360) return setDirection('Every direction is open.')
    set({ ...coneFor(section), panoramicMode: false })
    setDirection(`Widest open section: ${section.width}°, from ${section.from}° to ${section.to}°.`)
  }

  const facts: [string, string][] = [
    ['Highest obstacle', highest(layers, index, view)],
    ['Visible area', p.visible_km2 === undefined ? '–' : `${p.visible_km2.toFixed(1)} km²`],
    ['Farthest view, average', `${p.view_distance_km.toFixed(1)} km`],
    ['Height', p.ground_m === null ? '–' : `${Math.round(p.ground_m)} m`],
    ['Path', typeof p.path_distance_m === 'number' ? `${p.path_distance_m} m` : '–'],
  ]

  return (
    <section aria-label="Selected position"
      className="flex flex-col gap-2 rounded-lg border border-blue-200 bg-blue-50/40 p-2 text-xs">
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: QUALITY[qualityOfScore(p.score)].color }} />
        <h2 className="text-sm font-semibold text-zinc-800">{scoreText(p)}</h2>
        <button onClick={() => select(null)} aria-label="Close the selected position"
          className="ml-auto rounded p-1 text-zinc-500 hover:bg-zinc-100 md:mr-8">
          <X size={14} />
        </button>
      </div>
      {layers.angle && <MiniSkyline angle={layers.angle} position={index} view={view} />}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-zinc-600">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="text-zinc-800">{value}</dd>
          </div>
        ))}
      </dl>
      {view.fov < 20 && <p className="text-amber-700">Rough for narrow views, check the spot.</p>}
      {direction && <p aria-live="polite" className="font-semibold text-zinc-700">{direction}</p>}
      {layerError && (
        <p className="font-semibold text-red-600">
          The skyline could not be loaded ({layerError}). Calculate again.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass} onClick={() => void checkSpot(lng, lat)}>
          Check this spot
        </button>
        <button className={`${buttonClass} disabled:opacity-40`} disabled={!layers.angle}
          onClick={bestDirection}>
          Best direction here
        </button>
        <CompareButton pick={{
          label: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, lng, lat, pathM: p.path_distance_m,
        }} />
        <MapLink position={[lng, lat]} className="flex items-center" />
      </div>
    </section>
  )
}
