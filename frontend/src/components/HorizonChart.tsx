import { useEffect, useRef, useState } from 'react'
import { useMapStore } from '../store/useMapStore'
import type { HorizonEntry, PointView } from '../services/api'
import { chartModel, describeHorizon, type ChartModel } from '../services/chart'
import { QUALITY } from '../services/quality'

const HEIGHT = 150
const LEFT = 30
const BOTTOM = 18
const TOP = 6
const LABEL_PX = 12
const FILL = { open: '#94a3b8', tight: QUALITY.yellow.color, blocked: QUALITY.red.color }

/** The skyline as one stepped shape per status. */
function skyline(
  horizon: HorizonEntry[],
  status: keyof typeof FILL,
  model: ChartModel,
  x: (offset: number) => number,
  y: (angle: number) => number,
): string {
  const base = y(model.yMin)
  return horizon
    .map((h, i) =>
      h.status === status && h.angle_deg !== null
        ? // A little wider than the ray, so that no gaps show between neighbours.
          `M${x(i * model.step)} ${base}V${y(h.angle_deg)}H${x((i + 1) * model.step) + 0.3}V${base}Z`
        : '',
    )
    .join('')
}

export default function HorizonChart({ result }: { result: PointView }) {
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  const azimuth = useMapStore((s) => s.chartAzimuth)
  const setAzimuth = useMapStore((s) => s.setChartAzimuth)

  useEffect(() => {
    const element = container.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const { horizon } = result
  const target = result.meta.settings.target_altitude_deg
  const model = chartModel(horizon, target)
  const plot = Math.max(1, width - LEFT)
  const x = (offset: number) => LEFT + (offset / model.span) * plot
  const y = (angle: number) =>
    TOP + ((model.yMax - angle) / (model.yMax - model.yMin)) * (HEIGHT - TOP - BOTTOM)

  const index = horizon.findIndex((h) => h.azimuth === azimuth)
  const hovered = index < 0 ? null : horizon[index]

  function hover(clientX: number, box: DOMRect) {
    const offset = ((clientX - box.left - LEFT) / plot) * model.span
    const i = Math.min(horizon.length - 1, Math.max(0, Math.floor(offset / model.step)))
    setAzimuth(horizon[i].azimuth)
  }

  const summary = describeHorizon(horizon)

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-sm font-semibold text-zinc-800">Horizon</h2>
        <p className="text-xs text-zinc-600" aria-live="polite">
          {hovered
            ? `${Math.round(hovered.azimuth) % 360}°: ${
                hovered.angle_deg === null
                  ? 'no elevation data'
                  : `${hovered.angle_deg.toFixed(1)}° high, ${hovered.blocker_km.toFixed(2)} km away`
              }${hovered.status === 'unknown' ? ' (unknown)' : ''}`
            : `Free above ${target}°. Hover for details.`}
        </p>
      </div>
      <p className="sr-only">{summary}</p>
      <div ref={container}>
        <svg
          width="100%"
          height={HEIGHT}
          role="img"
          aria-label={summary}
          className="touch-none select-none"
          onPointerMove={(e) => hover(e.clientX, e.currentTarget.getBoundingClientRect())}
          onPointerDown={(e) => hover(e.clientX, e.currentTarget.getBoundingClientRect())}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setAzimuth(null)}
        >
          <defs>
            <pattern id="unknown-hatch" width="6" height="6" patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#71717a" strokeWidth="2" />
            </pattern>
          </defs>

          {(['open', 'tight', 'blocked'] as const).map((status) => (
            <path key={status} d={skyline(horizon, status, model, x, y)} fill={FILL[status]} />
          ))}
          {/* Unknown directions are hatched over the whole height. */}
          {horizon.map((h, i) =>
            h.status === 'unknown' ? (
              <rect key={h.azimuth} x={x(i * model.step)} y={TOP}
                width={(model.step / model.span) * plot + 0.3} height={HEIGHT - TOP - BOTTOM}
                fill="url(#unknown-hatch)" />
            ) : null,
          )}

          <line x1={LEFT} x2={width} y1={y(0)} y2={y(0)} stroke="#a1a1aa" strokeWidth="1" />
          <line x1={LEFT} x2={width} y1={y(target)} y2={y(target)} stroke="#1d4ed8"
            strokeWidth="1.5" strokeDasharray="6 3" />
          {/* The lowest label is left out where it would overlap the 0° one. */}
          {[...(y(model.yMin) - y(0) < LABEL_PX ? [] : [model.yMin]), 0, model.yMax].map((angle) => (
            <text key={angle} x={LEFT - 4} y={y(angle) + 3} textAnchor="end" fontSize="10"
              fill="#71717a">
              {angle}°
            </text>
          ))}
          {model.ticks.map((tick) => (
            <text key={tick.offset} x={x(tick.offset)} y={HEIGHT - 4}
              // A label at the edge would be cut off.
              textAnchor={x(tick.offset) > width - 14 ? 'end' : 'middle'}
              fontSize="10" fontWeight={tick.cardinal ? 700 : 400} fill="#52525b">
              {tick.label}
            </text>
          ))}
          {hovered && (
            <line x1={x((index + 0.5) * model.step)} x2={x((index + 0.5) * model.step)} y1={TOP}
              y2={HEIGHT - BOTTOM} stroke="#18181b" strokeWidth="1" />
          )}
        </svg>
      </div>
    </div>
  )
}
