/** The area result as one coloured cell per position. */

import { useEffect, useRef, useState } from 'react'
import type maplibregl from 'maplibre-gl'
import type { AreaResult } from '../../services/api'
import {
  filteredOut, heatmapPixels, heatValues, NIGHT_NO_DATA, NIGHT_STEPS, PALETTES, valueRange,
} from '../../services/heatmap'
import { qualityOfScore } from '../../services/quality'
import { sameView } from '../../services/skyline'
import { currentRun, isFaded, useMapStore, viewOfCone, type MapState } from '../../store/useMapStore'
import { removeHeatmap, setHeatmap, setHeatmapOpacity } from './layers'

/** What the label of "Compare within this area" shows. */
export type Range = [number, number] | null

const areaResult = (state: MapState): AreaResult | null => {
  const { result } = currentRun(state)
  return state.searchMode === 'area' && result?.type === 'FeatureCollection' ? result : null
}

export function useHeatmap(map: maplibregl.Map | null): Range {
  const result = useMapStore(areaResult)
  const layers = useMapStore((s) => s.runs.area.layers)
  const azimuth = useMapStore((s) => s.azimuth)
  const fov = useMapStore((s) => (s.panoramicMode ? 360 : s.fov))
  const target = useMapStore((s) => s.targetAltitudeDeg)
  const goal = useMapStore((s) => s.goal)
  const measure = useMapStore((s) => s.farMeasure)
  const palette = useMapStore((s) => s.palette)
  const compare = useMapStore((s) => s.compare)
  const red = useMapStore((s) => s.night === 'red')
  const minScore = useMapStore((s) => s.minScore)
  const maxBlockedDeg = useMapStore((s) => s.maxBlockedDeg)
  const visibility = useMapStore((s) => s.legendVisibility)
  const opacity = useMapStore((s) => s.heatOpacity)
  const faded = useMapStore(isFaded)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const frame = useRef<number | null>(null)
  const draw = useRef<() => void>(() => {})
  const [range, setRange] = useState<Range>(null)

  draw.current = () => {
    if (!map) return
    if (!result) {
      setRange(null)
      return removeHeatmap(map)
    }
    const view = viewOfCone(useMapStore.getState())
    const heat = heatValues(result, layers, view, goal, measure)
    const filtered = filteredOut(result, layers, view, { minScore, maxBlockedDeg })
    // The layers are on their way; until then the map stays as it is.
    if (!heat) {
      const needed = goal === 'sky' ? 'angle' : measure === 'area' ? 'visible' : 'farthest'
      return void useMapStore.getState().loadLayers([needed])
    }
    const hidden = (i: number) =>
      !visibility[qualityOfScore(Number.isNaN(heat.values[i]) ? null : heat.values[i])] ||
      (filtered?.(i) ?? false)
    const shown = compare
      ? valueRange(heat.values.filter((_, i) => !hidden(i))) : null
    setRange(shown)

    const { grid } = result.meta
    const cells = result.features.map((f) => f.properties.cell!)
    const image = heatmapPixels(grid, cells, heat.values, {
      palette: red ? NIGHT_STEPS : PALETTES[palette], noData: red ? NIGHT_NO_DATA : undefined,
      range: shown ?? undefined, hidden,
    })
    canvas.current ??= document.createElement('canvas')
    canvas.current.width = image.width
    canvas.current.height = image.height
    canvas.current.getContext('2d')!.putImageData(
      new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height), 0, 0,
    )
    setHeatmap(map, canvas.current, grid.corners)
  }

  // At most once per frame while the cone is dragged.
  useEffect(() => {
    if (!map || frame.current !== null) return
    frame.current = requestAnimationFrame(() => {
      frame.current = null
      draw.current()
    })
  }, [map, result, layers, azimuth, fov, target, goal, measure, palette, compare, minScore,
    maxBlockedDeg, visibility, red])

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
  }, [map])

  // An outdated result is faded.
  useEffect(() => {
    if (map) setHeatmapOpacity(map, faded ? opacity * 0.3 : opacity)
  }, [map, result, opacity, faded])

  // Turning is only live once the angles are there.
  useEffect(() => {
    const view = { azimuth, fov, target }
    if (result && !sameView(view, result.meta.settings)) {
      void useMapStore.getState().loadLayers(['angle'])
    }
  }, [result, azimuth, fov, target])

  return range
}
