import { useLayoutEffect, useRef, useState } from 'react'
import { useMapStore } from '../store/useMapStore'

const OFFSET = 14

export default function HoverTooltip() {
  const hover = useMapStore((s) => s.hover)
  const ref = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: 0, top: 0 })

  // Next to the pointer, flipped to the other side at the right and bottom edge.
  useLayoutEffect(() => {
    const box = ref.current
    const parent = box?.offsetParent
    if (!hover || !box || !parent) return
    const place = (at: number, size: number, room: number) =>
      Math.max(0, at + OFFSET + size > room ? at - OFFSET - size : at + OFFSET)
    setPosition({
      left: place(hover.x, box.offsetWidth, parent.clientWidth),
      top: place(hover.y, box.offsetHeight, parent.clientHeight),
    })
  }, [hover])

  if (!hover) return null

  return (
    <div
      ref={ref}
      className="pointer-events-none absolute z-20 w-max max-w-[260px] rounded-md border border-zinc-300 bg-white/95 px-2.5 py-1.5 text-xs shadow-lg"
      style={position}
    >
      {hover.detail.map((line, i) => (
        <div key={i} className={i === 0 ? 'font-semibold text-zinc-800' : 'text-zinc-700'}>
          {line}
        </div>
      ))}
      <div className={hover.detail.length ? 'mt-1 border-t border-zinc-200 pt-1' : ''}>
        <div className="text-zinc-600">
          {hover.lat.toFixed(5)}, {hover.lng.toFixed(5)}
        </div>
        {hover.elevation != null && (
          <div className="text-zinc-600">Elevation: {Math.round(hover.elevation)} m</div>
        )}
        {hover.features.length > 0 && (
          <div className="text-zinc-600">{hover.features.join(' · ')}</div>
        )}
      </div>
    </div>
  )
}
