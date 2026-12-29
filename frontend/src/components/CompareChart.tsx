import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { HorizonEntry } from '../services/api'
import { chartModel, windowParts } from '../services/chart'
import { compareModel, linePaths, SERIES } from '../services/compare'
import type { View } from '../services/skyline'

const HEIGHT = 220
const LEFT = 34
const TOP = 8
const BOTTOM = 200

/** The skylines of the spots on top of each other, all around the circle. */
export default function CompareChart({ horizons, labels, view }: {
  horizons: (HorizonEntry[] | null)[]
  labels: string[]
  view: View
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const [at, setAt] = useState<number | null>(null) // azimuth under the pointer

  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const known = horizons.filter((h) => h !== null)
  const { yMin, yMax } = compareModel(known, view.target)
  // The searched direction in the middle.
  const left = view.fov >= 360 ? 0 : (view.azimuth - 180 + 360) % 360
  const plot = Math.max(1, width - LEFT)
  const offset = (azimuth: number) => (((azimuth - left) % 360) + 360) % 360
  const x = (azimuth: number) => LEFT + (offset(azimuth) / 360) * plot
  const y = (angle: number) => TOP + ((yMax - angle) / (yMax - yMin)) * (BOTTOM - TOP)
  const scale = chartModel([], view.target, left, 360)
  // In the order of the chart, so that no line runs back across it.
  const ordered = (horizon: HorizonEntry[]) =>
    [...horizon].sort((a, b) => offset(a.azimuth) - offset(b.azimuth))

  const move = (e: PointerEvent) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left
    const share = Math.min(0.999, Math.max(0, (px - LEFT) / plot))
    setAt(Math.round(((left + share * 360) % 360) * 2) / 2 % 360)
  }
  const readout = at === null
    ? 'Hover to read the height of each skyline.'
    : `${at}°: ` + horizons.map((horizon, i) => {
        const angle = horizon?.[Math.round(at * 2) % 720]?.angle_deg
        return `${labels[i]} ${angle === null || angle === undefined ? '–' : `${angle.toFixed(1)}°`}`
      }).join(' · ')

  return (
    <div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-700">
        {labels.map((label, i) => (
          <li key={`${i} ${label}`} className="flex items-center gap-1.5">
            <svg width="28" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="28" y2="4" stroke={SERIES[i].color} strokeWidth="2"
                strokeDasharray={SERIES[i].dash} />
            </svg>
            {label} <span className="sr-only">({SERIES[i].name} line)</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-zinc-600">{readout}</p>
      <div ref={box}>
        <svg width="100%" height={HEIGHT} role="img" className="touch-none select-none"
          aria-label={`Skylines of ${labels.join(', ')}`}
          onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
          <line x1={LEFT} x2={width} y1={y(0)} y2={y(0)} stroke="#a1a1aa" />
          {view.fov < 360 && windowParts(scale, view.azimuth, view.fov).map(([from, to]) => (
            <rect key={from} x={LEFT + (from / 360) * plot} y={TOP}
              width={((to - from) / 360) * plot} height={BOTTOM - TOP}
              fill="#1e78ff" opacity="0.08" />
          ))}
          <line x1={LEFT} x2={width} y1={y(view.target)} y2={y(view.target)}
            stroke="var(--color-blue-700, #1d4ed8)" strokeDasharray="1 4" />
          {[yMin, 0, yMax].map((angle) => (
            <text key={angle} x={LEFT - 4} y={y(angle) + 3} textAnchor="end" fontSize="10"
              fill="var(--color-zinc-500, #71717a)">{angle}°</text>
          ))}
          {scale.ticks.map((tick) => (
            <text key={tick.offset} x={LEFT + (tick.offset / 360) * plot} y={BOTTOM + 14}
              textAnchor={tick.offset > 340 ? 'end' : 'middle'} fontSize="10"
              fontWeight={tick.cardinal ? 700 : 400} fill="var(--color-zinc-600, #52525b)">
              {tick.label}
            </text>
          ))}
          {horizons.map((horizon, i) => {
            if (!horizon) return null
            const paths = linePaths(ordered(horizon), x, y)
            return (
              <g key={i} fill="none" stroke={SERIES[i].color} strokeWidth="2"
                strokeDasharray={SERIES[i].dash}>
                <path data-series={i} d={paths.known} />
                <path data-unknown={i} d={paths.unknown} opacity="0.3" />
              </g>
            )
          })}
          {at !== null && (
            <line x1={x(at)} x2={x(at)} y1={TOP} y2={BOTTOM}
              stroke="var(--color-zinc-900, #18181b)" />
          )}
        </svg>
      </div>
      <p className="text-[10px] text-zinc-500">Faded: the elevation data ends early there.</p>
    </div>
  )
}
