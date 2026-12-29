import { useEffect } from 'react'
import { Ban, Play } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { canCalculate, currentRun, isOutdated, useMapStore } from '../../store/useMapStore'
import { isRunning } from '../../services/jobTracker'
import {
  areaLimitError, CROSSING_OUTLINE, expectedSeconds, formatDuration,
} from '../../services/request'
import { selfIntersects } from '../../services/geometry'

const UNDO_MS = 10_000

/** Always visible: what a calculation costs, and the button that starts it. */
export default function CalculateBar() {
  const { searchMode, searchPolygon, gridStepM, points, limits, undo } = useMapStore(
    useShallow((s) => ({
      searchMode: s.searchMode, searchPolygon: s.searchPolygon, gridStepM: s.gridStepM,
      points: s.estimatedPointCount, limits: s.limits,
      undo: s.undo,
    })),
  )
  const ready = useMapStore(canCalculate)
  const outdated = useMapStore(isOutdated)
  const running = useMapStore((s) => isRunning(currentRun(s).jobState))
  const hasPosition = useMapStore((s) => s.observer !== null)
  const { calculate, cancel, undoReset, forgetUndo } = useMapStore.getState()

  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(forgetUndo, UNDO_MS)
    return () => clearTimeout(timer)
  }, [undo, forgetUndo])

  const area = searchMode !== 'point'
  const sight = searchMode === 'sight'
  const hasTarget = useMapStore((s) => s.sightTarget !== null)
  const crossing = useMapStore((s) => selfIntersects(s.draftVertices, false))
  const limitError = area
    ? crossing ? CROSSING_OUTLINE : areaLimitError(searchPolygon, gridStepM, limits)
    : null
  // One line per position is far faster than the speed measured for all directions.
  const expected = limitError || sight ? null : expectedSeconds(points, limits.rays_per_s)
  const hint = sight && !hasTarget
    ? 'Choose a target: click it on the map or search for a peak.'
    : area
    ? searchPolygon
      ? `≈ ${points.toLocaleString()} positions${
          expected === null ? '' : `, about ${formatDuration(expected)}`
        }`
      : 'Draw an area on the map, then click “Finish area”.'
    : hasPosition
      ? null
      : 'Click the map to set your position.'

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-zinc-200 bg-white px-4 py-2">
      {undo && (
        <p className="flex items-center justify-between text-xs text-zinc-700">
          Everything was reset.
          <button onClick={undoReset} className="font-semibold text-emerald-700 underline">
            Undo
          </button>
        </p>
      )}
      {outdated && (
        <p className="text-xs font-semibold text-amber-700">Settings changed, calculate again.</p>
      )}
      {limitError ? (
        <p className="text-xs font-semibold text-red-600">{limitError}</p>
      ) : (
        hint && <p className="text-center text-xs text-zinc-500">{hint}</p>
      )}
      {running ? (
        <button onClick={() => void cancel()}
          className="flex items-center justify-center gap-2 rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700">
          <Ban size={16} /> Cancel
        </button>
      ) : (
        <button onClick={() => void calculate()} disabled={!ready}
          className="flex items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40">
          <Play size={16} /> Calculate
        </button>
      )}
    </div>
  )
}
