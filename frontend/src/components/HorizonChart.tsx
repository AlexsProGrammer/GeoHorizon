import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useMapStore, viewOfCone } from '../store/useMapStore'
import type { HorizonEntry, PointView } from '../services/api'
import { coneEntries, KIND_NAMES, liveHorizon, RAY_STEP } from '../services/answer'
import {
  chartModel, describeHorizon, gripAt, normalise, turnedTo, widthTo, windowParts,
  type ChartModel, type Grip,
} from '../services/chart'
import { LABEL_ROWS, peakText, placeLabels } from '../services/peaks'
import { copyPicture } from '../services/picture'
import { QUALITY } from '../services/quality'
import { RANGES } from '../services/share'
import { buttonClass } from './ResultsPanel'
import { SkyControls, SkyPathLayer, SkySentence } from './SkyChart'
import { useSkyView } from '../hooks/useSky'

const HEIGHT = 162
const LEFT = 30
const TOP = 6
const PLOT_BOTTOM = 132 // below it: the direction labels and the checked distance
const STRIP_Y = 148
const STRIP_HEIGHT = 9
const LABEL_PX = 12
const KIND_FILL = ['#a1a1aa', '#8d7f72', '#4d7c4f', '#64748b'] // nothing, terrain, green, building
const EARLY_FROM_KM = 10
const SHADES = 5
const LABEL_ROW_PX = 12 // one row of peak names above the plot
const CLICK_PX = 3
const BIG_STEP_DEG = 10
const CURSORS: Record<Grip, string> = {
  move: 'grab', left: 'ew-resize', right: 'ew-resize', target: 'ns-resize',
}

interface Drag {
  grip: Grip | null // ``null``: only a click
  x: number
  y: number
  azimuth: number // of the cone when the drag began
  offset: number // and of the pointer
  model: ChartModel // the scale does not move under the pointer
  moved: boolean
}

export default function HorizonChart({ result }: { result: PointView }) {
  const container = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<Drag | null>(null)
  const [width, setWidth] = useState(600)
  const [zoomed, setZoomed] = useState(false)
  const [cursor, setCursor] = useState('default')
  const [picture, setPicture] = useState<string | null>(null)
  const [dragModel, setDragModel] = useState<ChartModel | null>(null)
  const view = useMapStore(useShallow(viewOfCone))
  const azimuth = useMapStore((s) => s.chartAzimuth)
  const pinned = useMapStore((s) => s.chartPinned)
  const { set, setChartAzimuth, pinChart, releaseChart } = useMapStore.getState()
  const sky = useSkyView()

  useEffect(() => {
    const element = container.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && releaseChart()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [releaseChart])

  const { settings } = result.meta
  const horizon = liveHorizon(result, view.target)
  // The whole circle with the searched direction in the middle, or the cone with some room.
  const margin = Math.max(5, view.fov / 4)
  const canZoom = view.fov + 2 * margin < 360
  const span = zoomed && canZoom ? view.fov + 2 * margin : 360
  const left = (zoomed && canZoom ? view.azimuth - span / 2 : settings.azimuth - 180) -
    RAY_STEP / 2
  // With a path there is room above the horizon to see it arrive.
  const model = dragModel ??
    chartModel(horizon, sky.view
      ? Math.max(view.target, ...horizon.map((h) => (h.angle_deg ?? 0) + 4), 4)
      : view.target, left, span)
  const plot = Math.max(1, width - LEFT)
  const pxPerDeg = plot / model.span
  const x = (offset: number) => LEFT + offset * pxPerDeg
  const y = (angle: number) =>
    TOP + ((model.yMax - angle) / (model.yMax - model.yMin)) * (PLOT_BOTTOM - TOP)
  /** Offset of the left edge of a ray. */
  const rayOffset = (entry: HorizonEntry) => normalise(entry.azimuth - model.left - RAY_STEP / 2)
  const shown = horizon.filter((entry) => rayOffset(entry) < model.span)
  const names = placeLabels(result.peaks ?? [], {
    x: (towards) => {
      const offset = normalise(towards - model.left)
      return offset < model.span ? x(offset) : null
    },
    width,
  })
  // Room above the plot, only when there are names to put there.
  const headroom = names.length ? LABEL_ROWS * LABEL_ROW_PX : 0

  const at = (deg: number) => horizon[Math.round(normalise(deg) / RAY_STEP) % horizon.length]
  const picked = azimuth === null ? null : at(azimuth)

  const pointer = (e: PointerEvent) => {
    const box = svg.current!.getBoundingClientRect()
    const px = e.clientX - box.left
    const py = e.clientY - box.top - headroom
    const offset = Math.min(model.span, Math.max(0, (px - LEFT) / pxPerDeg))
    const grip = py <= PLOT_BOTTOM && px >= LEFT
      ? gripAt(model, view, offset, pxPerDeg, py - y(view.target))
      : null
    return { px, py, offset, grip }
  }

  function down(e: PointerEvent) {
    const { px, py, offset, grip } = pointer(e)
    drag.current = { grip, x: px, y: py, azimuth: view.azimuth, offset, model, moved: false }
    e.currentTarget.setPointerCapture(e.pointerId)
    setChartAzimuth(at(model.left + offset).azimuth)
  }

  function move(e: PointerEvent) {
    const { px, py, offset, grip } = pointer(e)
    const current = drag.current
    if (!current) {
      setCursor(grip ? CURSORS[grip] : 'crosshair')
      setChartAzimuth(at(model.left + offset).azimuth)
      return
    }
    current.moved ||= Math.hypot(px - current.x, py - current.y) > CLICK_PX
    if (!current.moved || !current.grip) return
    setDragModel(current.model)
    if (current.grip === 'move') {
      set({ azimuth: turnedTo(current.azimuth, current.offset, offset) })
    } else if (current.grip === 'target') {
      const { min, max, step } = RANGES.targetAltitudeDeg
      const angle = model.yMax - ((py - TOP) / (PLOT_BOTTOM - TOP)) * (model.yMax - model.yMin)
      set({ targetAltitudeDeg: Math.min(max, Math.max(min, Math.round(angle / step) * step)) })
    } else {
      set({ fov: widthTo(view.azimuth, model.left + offset) })
    }
  }

  function up(e: PointerEvent) {
    const current = drag.current
    drag.current = null
    setDragModel(null)
    if (current && !current.moved) pinChart(at(model.left + pointer(e).offset).azimuth)
  }

  function key(e: KeyboardEvent) {
    const sign = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!sign) return
    e.preventDefault()
    const from = picked?.azimuth ?? view.azimuth
    const next = at(from + sign * (e.shiftKey ? BIG_STEP_DEG : RAY_STEP)).azimuth
    if (next !== azimuth) {
      releaseChart()
      pinChart(next)
    }
  }

  // One path per colour: 720 rays.
  const columns = (entries: HorizonEntry[]) => entries.map((h) => h.angle_deg === null ? '' :
    // A little wider than the ray, so that no gaps show between neighbours.
    `M${x(rayOffset(h))} ${PLOT_BOTTOM}V${y(h.angle_deg)}H${x(rayOffset(h) + RAY_STEP) + 0.3}V${PLOT_BOTTOM}Z`,
  ).join('')
  const tops = (status: HorizonEntry['status']) => shown.map((h) =>
    h.status === status && h.angle_deg !== null
      ? `M${x(rayOffset(h))} ${y(h.angle_deg)}H${x(rayOffset(h) + RAY_STEP) + 0.3}`
      : '').join('')
  const strip = (entries: HorizonEntry[], top: number, height: number) =>
    entries.map((h) =>
      `M${x(rayOffset(h))} ${top}v${height}H${x(rayOffset(h) + RAY_STEP) + 0.3}v${-height}Z`).join('')
  const shadeOf = (h: HorizonEntry) =>
    Math.min(SHADES, Math.max(1, Math.ceil((h.checked_km / settings.horizon_km) * SHADES)))
  const earlyKm = Math.min(EARLY_FROM_KM, settings.horizon_km)

  const summary = describeHorizon(coneEntries(horizon, view))
  const readout = picked
    ? `${Math.round(picked.azimuth * 2) / 2}°: ${
        picked.angle_deg === null
          ? 'no elevation data'
          : `${picked.angle_deg.toFixed(1)}° high, ${KIND_NAMES[picked.kind]}, ${
              picked.blocker_km.toFixed(2)} km away`
      }${picked.status === 'unknown' ? ' (unknown)' : ''}`
    : `Free above ${view.target}°. Hover for details, click to keep them.`
  const windows = windowParts(model, view.azimuth, view.fov)
  // Everything outside the cone.
  const outside = windows.slice().sort((a, b) => a[0] - b[0]).reduce<[number, number][]>(
    (gaps, [from, to]) => {
      const last = gaps.pop()!
      return [...gaps, [last[0], from], [to, last[1]]]
    }, [[0, model.span]]).filter(([from, to]) => to - from > 1e-6)

  async function copy() {
    const [lng, lat] = result.observer
    const date = new Date().toISOString().slice(0, 10)
    const caption = `Horizon at ${lat.toFixed(5)}, ${lng.toFixed(5)} · ${date} · GeoHorizon`
    try {
      const done = await copyPicture(svg.current!, caption, `geohorizon-horizon-${date}.png`)
      setPicture(done === 'copied' ? 'Copied' : 'Saved')
    } catch {
      setPicture('No picture')
    }
    setTimeout(() => setPicture(null), 3000)
  }

  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold text-zinc-800">Horizon</h2>
        <p className="min-w-0 flex-1 text-xs text-zinc-600" aria-live="polite">
          {readout}{pinned && picked ? ' · Esc to release' : ''}
        </p>
        {canZoom && (
          <button className={buttonClass} aria-pressed={zoomed} onClick={() => setZoomed(!zoomed)}>
            {zoomed ? 'Show all directions' : 'Zoom to the cone'}
          </button>
        )}
        <button className={buttonClass} onClick={() => void copy()}>
          {picture ?? 'Copy picture'}
        </button>
      </div>
      <SkySentence sky={sky} />
      <p className="sr-only">{summary}</p>
      <div ref={container} tabIndex={0} onKeyDown={key} role="group"
        aria-label="Horizon chart. Arrow keys move along the horizon, with Shift in steps of 10 degrees."
        className="rounded focus-visible:outline-2 focus-visible:outline-blue-600">
        <svg
          ref={svg}
          width="100%"
          height={HEIGHT + headroom}
          role="img"
          aria-label={summary}
          className="touch-none select-none"
          style={{ cursor }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => {
            drag.current = null
            setDragModel(null)
          }}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setChartAzimuth(null)}
        >
          <defs>
            <pattern id="unknown-hatch" width="6" height="6" patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--color-zinc-500, #71717a)" strokeWidth="2" />
            </pattern>
          </defs>
          <g transform={`translate(0 ${headroom})`}>

          {KIND_FILL.map((fill, kind) => (
            <path key={fill} d={columns(shown.filter((h) => h.kind === kind))} fill={fill} />
          ))}
          {/* Unknown directions are hatched over the whole height. */}
          <path d={strip(shown.filter((h) => h.status === 'unknown'), TOP, PLOT_BOTTOM - TOP)}
            fill="url(#unknown-hatch)" />
          {/* A line on top says the status, so that it does not depend on the fill. */}
          <path d={tops('tight')} stroke={QUALITY.yellow.color} strokeWidth="2" fill="none" />
          <path d={tops('blocked')} stroke={QUALITY.red.color} strokeWidth="2" fill="none" />

          <line x1={LEFT} x2={width} y1={y(0)} y2={y(0)} stroke="#a1a1aa" strokeWidth="1" />
          {outside.map(([from, to]) => (
            <rect key={from} x={x(from)} y={TOP} width={(to - from) * pxPerDeg}
              height={PLOT_BOTTOM - TOP} fill="var(--color-white, #ffffff)" opacity="0.65" />
          ))}
          {view.fov < 360 && windows.map(([from, to]) => (
            <rect key={from} data-cone x={x(from)} y={TOP} width={(to - from) * pxPerDeg}
              height={PLOT_BOTTOM - TOP} fill="none" stroke="#1e78ff" strokeWidth="1.5" />
          ))}
          <line data-target x1={LEFT} x2={width} y1={y(view.target)} y2={y(view.target)}
            stroke="var(--color-blue-700, #1d4ed8)" strokeWidth="1.5" strokeDasharray="6 3" />

          {/* The lowest label is left out where it would overlap the 0° one. */}
          {[...(y(model.yMin) - y(0) < LABEL_PX ? [] : [model.yMin]), 0, model.yMax].map((angle) => (
            <text key={angle} x={LEFT - 4} y={y(angle) + 3} textAnchor="end" fontSize="10"
              fill="var(--color-zinc-500, #71717a)">
              {angle}°
            </text>
          ))}
          {model.ticks.map((tick) => (
            <text key={tick.offset} x={x(tick.offset)} y={PLOT_BOTTOM + 12}
              // A label at the edge would be cut off.
              textAnchor={x(tick.offset) > width - 14 ? 'end' : 'middle'}
              fontSize="10" fontWeight={tick.cardinal ? 700 : 400} fill="var(--color-zinc-600, #52525b)">
              {tick.label}
            </text>
          ))}

          {/* Darker: checked farther. Hatched: the data ends early. */}
          <text x={LEFT - 4} y={STRIP_Y + STRIP_HEIGHT - 1} textAnchor="end" fontSize="9"
            fill="var(--color-zinc-500, #71717a)">
            data
          </text>
          {Array.from({ length: SHADES }, (_, i) => (
            <path key={i} d={strip(shown.filter((h) => shadeOf(h) === i + 1), STRIP_Y, STRIP_HEIGHT)}
              fill="var(--color-zinc-700, #3f3f46)" opacity={(i + 1) / SHADES} />
          ))}
          <path d={strip(shown.filter((h) => h.checked_km < earlyKm), STRIP_Y, STRIP_HEIGHT)}
            fill="var(--color-white, #ffffff)" />
          <path d={strip(shown.filter((h) => h.checked_km < earlyKm), STRIP_Y, STRIP_HEIGHT)}
            fill="url(#unknown-hatch)" />

          <SkyPathLayer sky={sky} model={model} x={x} y={y}
            plot={{ left: LEFT, right: width, top: TOP, bottom: PLOT_BOTTOM }} />

          {picked && rayOffset(picked) < model.span && (
            <line x1={x(rayOffset(picked) + RAY_STEP / 2)} x2={x(rayOffset(picked) + RAY_STEP / 2)}
              y1={TOP} y2={STRIP_Y + STRIP_HEIGHT} stroke="var(--color-zinc-900, #18181b)"
              strokeWidth={pinned ? 2 : 1} />
          )}

          {names.map(({ peak, x: at, row, anchor }) => {
            const base = row * LABEL_ROW_PX - headroom + 9
            return (
              <g key={`${peak.lng} ${peak.lat}`} data-peak>
                <title>{peakText(peak)}</title>
                <line x1={at} x2={at} y1={base + 3}
                  y2={y(Math.min(model.yMax, peak.angle_deg))}
                  stroke="var(--color-zinc-500, #71717a)" strokeWidth="0.75" />
                <text x={at} y={base} textAnchor={anchor} fontSize="10"
                  fill="var(--color-zinc-800, #27272a)">
                  {peak.name}
                </text>
              </g>
            )
          })}
          </g>
        </svg>
      </div>
      <SkyControls sky={sky} />
      <ul className="flex flex-wrap gap-x-3 text-[10px] text-zinc-500">
        {['Terrain', 'Forest or trees', 'Building'].map((label, i) => (
          <li key={label} className="flex items-center gap-1">
            <span className="h-2 w-2" style={{ backgroundColor: KIND_FILL[i + 1] }} /> {label}
          </li>
        ))}
        <li className="flex items-center gap-1">
          <span className="h-0.5 w-3" style={{ backgroundColor: QUALITY.red.color }} /> Blocked
        </li>
      </ul>
    </div>
  )
}
