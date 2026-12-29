import { useEffect, useMemo } from 'react'
import { rankSpots } from '../services/spots'
import { liveResult, sameView, SUMMARY_LAYERS } from '../services/skyline'
import { currentRun, useMapStore } from '../store/useMapStore'

/**
 * The area result through the cone as it last rested. While the layers for that
 * are loading, ``pending`` is set and the server's own values are shown.
 */
export function useLiveArea() {
  const result = useMapStore((s) => {
    const { result } = currentRun(s)
    return result?.type === 'FeatureCollection' ? result : null
  })
  const layers = useMapStore((s) => s.runs.area.layers)
  const view = useMapStore((s) => s.settled)
  const live = useMemo(() => result && liveResult(result, layers, view), [result, layers, view])
  const pending = result !== null && live === null

  useEffect(() => {
    if (pending) void useMapStore.getState().loadLayers([...SUMMARY_LAYERS])
  }, [pending, result])

  const asked = !result || pending || sameView(view, result.meta.settings)
  return { result: live ?? result, layers, view, pending, asked }
}

/** ``useLiveArea`` with the indices of its best spots. */
export function useRankedArea() {
  const area = useLiveArea()
  const goal = useMapStore((s) => s.goal)
  const measure = useMapStore((s) => s.farMeasure)
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const ranked = useMemo(
    () =>
      area.result
        ? rankSpots(area.result, goal, { minScore, maxBlockedDeg }, area.asked, measure)
        : [],
    [area.result, area.asked, goal, measure, minScore, maxBlockedDeg],
  )
  return { ...area, ranked, goal, measure }
}
