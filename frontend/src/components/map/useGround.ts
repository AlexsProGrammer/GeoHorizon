/** The visible ground of a point result, as an image below the cone. */

import { useEffect, useRef } from 'react'
import type maplibregl from 'maplibre-gl'
import { fetchLayer } from '../../services/api'
import { decodeGround, groundPixels } from '../../services/ground'
import { currentRun, isFaded, useMapStore } from '../../store/useMapStore'
import { removeGround, setGround, setGroundOpacity } from './layers'

const OPACITY = 0.85
const OUTDATED_OPACITY = 0.25

export function useGround(map: maplibregl.Map | null) {
  const result = useMapStore((s) => {
    const { result } = currentRun(s)
    return s.searchMode === 'point' && result?.type === 'PointView' ? result : null
  })
  const resultId = useMapStore((s) => s.runs.point.resultId)
  const ground = useMapStore((s) => s.ground)
  const visibility = useMapStore((s) => s.legendVisibility)
  const faded = useMapStore(isFaded)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const image = ground && ground.id === resultId ? ground.image : null

  useEffect(() => {
    const { ground } = useMapStore.getState()
    if (!result || !resultId || ground?.id === resultId) return
    let replaced = false
    useMapStore.setState({ groundError: null })
    fetchLayer(resultId, 'ground')
      .then((png) => decodeGround(png, result.meta.ground))
      .then((decoded) => {
        if (!replaced) useMapStore.setState({ ground: { id: resultId, image: decoded } })
      })
      .catch((error: Error) => {
        if (!replaced) useMapStore.setState({ groundError: error.message })
      })
    return () => void (replaced = true)
  }, [result, resultId])

  useEffect(() => {
    if (!map) return
    if (!result || !image) return removeGround(map)
    canvas.current ??= document.createElement('canvas')
    canvas.current.width = canvas.current.height = image.size
    const pixels = groundPixels(image, visibility) as Uint8ClampedArray<ArrayBuffer>
    canvas.current.getContext('2d')!.putImageData(new ImageData(pixels, image.size, image.size), 0, 0)
    setGround(map, canvas.current, image.corners)
  }, [map, result, image, visibility])

  useEffect(() => {
    if (map) setGroundOpacity(map, faded ? OUTDATED_OPACITY : OPACITY)
  }, [map, image, faded])
}
