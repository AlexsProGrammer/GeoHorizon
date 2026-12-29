import { LngLatBounds, type Map as MapLibre } from 'maplibre-gl'
import { circleAround } from '../services/geometry'
import { currentRun, useMapStore } from '../store/useMapStore'

const RADII_KM = [1, 2, 5, 10, 20]

const grey = 'rounded bg-zinc-200 px-2.5 py-1 text-xs font-semibold text-zinc-700 hover:bg-zinc-300'

/** Below the map while areas are searched: what to do, and shortcuts to an area. */
export default function AreaBar({ map }: { map: MapLibre | null }) {
  const polygon = useMapStore((s) => s.searchPolygon)
  const corners = useMapStore((s) => s.draftVertices.length)
  const hasResult = useMapStore((s) => currentRun(s).result !== null)
  const editing = useMapStore((s) => s.editingArea)
  const needsTarget = useMapStore((s) => s.searchMode === 'sight' && s.sightTarget === null)
  const { finishArea, clearArea, undoDraftVertex, setArea, setEditingArea } = useMapStore.getState()
  // The shortcuts replace the area, so not while a result is only being read.
  const drawing = !polygon || !hasResult || editing

  // With its corners shown, to adjust it.
  const replaceArea = (vertices: [number, number][]) => {
    setArea(vertices)
    setEditingArea(true)
  }

  // The whole area into view, so that no corner hides behind this bar.
  const edit = () => {
    const ring = polygon!.geometry.coordinates[0] as [number, number][]
    const bounds = ring.reduce((b, v) => b.extend(v), new LngLatBounds(ring[0], ring[0]))
    map?.fitBounds(bounds, { padding: { top: 60, left: 40, right: 60, bottom: 110 }, duration: 0 })
    setEditingArea(true)
  }

  const visibleMap = () => {
    const bounds = map!.getBounds()
    const [west, south, east, north] = [
      bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth(),
    ]
    replaceArea([[west, south], [east, south], [east, north], [west, north]])
  }
  const circle = (radiusKm: number) => {
    const { lng, lat } = map!.getCenter()
    replaceArea(circleAround([lng, lat], radiusKm * 1000))
  }

  return (
    <div className="absolute bottom-6 left-1/2 z-10 flex w-max max-w-[94%] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 shadow-lg max-md:bottom-14">
      <span className="text-xs text-zinc-600">
        {needsTarget
          ? 'Click the map on the target'
          : polygon
          ? !hasResult
            ? 'Area set: adjust or click Calculate'
            : editing
              ? 'Drag corners or the area'
              : 'Click a position for details'
          : corners < 3
            ? 'Click the map to add corners'
            : 'Add more corners or finish the area'}
      </span>
      {corners >= 3 && (
        <button onClick={finishArea}
          className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700">
          Finish area
        </button>
      )}
      {corners > 0 && <button onClick={undoDraftVertex} className={grey}>Undo last corner</button>}
      {drawing && map && corners === 0 && (
        <>
          <button onClick={visibleMap} className={grey}>Use the visible map</button>
          <select value="" aria-label="Circle around the middle of the map" className={grey}
            onChange={(e) => e.target.value && circle(Number(e.target.value))}>
            <option value="">Circle around the centre…</option>
            {RADII_KM.map((km) => (
              <option key={km} value={km}>{km} km radius</option>
            ))}
          </select>
        </>
      )}
      {polygon && hasResult && (
        <button onClick={editing ? () => setEditingArea(false) : edit} aria-pressed={editing}
          className={grey}>
          {editing ? 'Done editing' : 'Edit area'}
        </button>
      )}
      <button onClick={clearArea} className={grey}>Clear</button>
    </div>
  )
}
