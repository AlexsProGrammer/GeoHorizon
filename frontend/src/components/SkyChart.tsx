/** The sun, moon or planet on the horizon chart, with its words and time slider. */

import { useMemo } from 'react'
import {
  bodyName, clock, crossingText, dayLabel, freeText, type Crossing,
} from '../services/aim'
import { normalise, windowParts, type ChartModel } from '../services/chart'
import { useSkyView } from '../hooks/useSky'
import { useMapStore } from '../store/useMapStore'

export type SkyView = ReturnType<typeof useSkyView>

const DISC = 'var(--color-amber-700, #b45309)'
const MARK_MS = 30 * 60_000
const DRAWN_EVERY = 5 // minutes of the path

export function SkyPathLayer({ sky: { view, disc, at, sky }, model, x, y, plot }: {
  sky: SkyView
  model: ChartModel
  x: (offset: number) => number
  y: (angle: number) => number
  plot: { left: number; right: number; top: number; bottom: number }
}) {
  const year = view?.moment.getFullYear()
  const extremes = useMemo(
    () => (sky && at && year && view?.body === 'Sun' ? sky.solstices(at.place, year) : []),
    [sky, at, year, view?.body],
  )
  if (!view) return null
  const offset = (azimuth: number) => normalise(azimuth - model.left)
  const pxPerDeg = x(1) - x(0)

  let line = ''
  let last: number | null = null
  view.path.forEach((point, i) => {
    if (i % DRAWN_EVERY) return
    const here = offset(point.azimuth)
    // A new stroke where the path leaves one edge and returns at the other.
    line += `${last === null || Math.abs(here - last) > 180 ? 'M' : 'L'}${x(here)} ${y(point.altitude)}`
    last = here
  })
  const marks = view.path.filter((p) => p.time % MARK_MS === 0)
  // Labels of full hours, as many as have room.
  const every = pxPerDeg * 15 > 30 ? 1 : 2
  const radius = view.body === 'Sun' || view.body === 'Moon' ? 0.27 : 0

  return (
    <g pointerEvents="none">
      <clipPath id="sky-clip">
        <rect x={plot.left} y={plot.top} width={plot.right - plot.left}
          height={plot.bottom - plot.top} />
      </clipPath>
      <g clipPath="url(#sky-clip)">
        {/* Where the sun rises and sets between the longest and the shortest day. */}
        {(['rise', 'set'] as const).map((kind) => {
          const [a, b] = extremes.filter((e) => e.kind === kind).map((e) => e.azimuth)
          return a !== undefined && b !== undefined &&
            windowParts(model, (a + b) / 2, Math.abs(a - b)).map(([from, to]) => (
              <rect key={`${kind}${from}`} data-year-band x={x(from)} y={plot.top} height={5}
                width={(to - from) * pxPerDeg} fill={DISC} opacity="0.45">
                <title>{`Sun${kind} during the year`}</title>
              </rect>
            ))
        })}
        <path data-sky-path d={line} fill="none" stroke={DISC} strokeWidth="1.5"
          strokeDasharray="4 2" />
        {marks.map((p) => {
          const time = new Date(p.time)
          return (
            <g key={p.time}>
              <circle cx={x(offset(p.azimuth))} cy={y(p.altitude)} r={2} fill={DISC} />
              {time.getMinutes() === 0 && time.getHours() % every === 0 && (
                <text x={x(offset(p.azimuth))} y={y(p.altitude) - 5} textAnchor="middle"
                  fontSize="9" fill={DISC}>
                  {clock(time)}
                </text>
              )}
            </g>
          )
        })}
        {disc && (
          <g data-sky-disc>
            {/* In its real size, with a ring so that it can be found. */}
            <ellipse cx={x(offset(disc.azimuth))} cy={y(disc.altitude)}
              rx={Math.max(1, radius * pxPerDeg)}
              ry={Math.max(1, y(0) - y(radius))} fill={DISC} />
            <circle cx={x(offset(disc.azimuth))} cy={y(disc.altitude)}
              r={Math.max(6, radius * pxPerDeg + 3)} fill="none" stroke={DISC} />
          </g>
        )}
      </g>
    </g>
  )
}

/** The moment in words, above the chart. */
export function SkySentence({ sky: { view, horizon } }: { sky: SkyView }) {
  if (!view || !horizon) return null
  const { body, kind, crossing } = view
  return (
    <div className="text-xs">
      {crossing ? (
        <>
          <p className="font-semibold text-zinc-800">
            {crossingText(body, kind, crossing as Crossing, view.official)}
          </p>
          {crossing.others.length > 0 && (
            <p className="text-zinc-600">
              It also {kind === 'set' ? 'disappears' : 'appears'} at{' '}
              {crossing.others.map(clock).join(', ')}.
            </p>
          )}
          {crossing.unknown && (
            <p className="text-amber-700">The elevation data ends early in that direction.</p>
          )}
        </>
      ) : (
        <p className="font-semibold text-amber-700">
          {bodyName(body)} does not get above the skyline
          {view.official ? ' on this day here.' : ' before it sets.'}
        </p>
      )}
    </div>
  )
}

/** The time slider, and what the year looks like. */
export function SkyControls({ sky: { view, disc, shownAt, at, sky } }: { sky: SkyView }) {
  const setSkyAt = useMapStore((s) => s.setSkyAt)
  const skyGoal = useMapStore((s) => s.skyGoal)
  // The value at rest: a whole year is too much work for every step of a drag.
  const target = useMapStore((s) => s.settled.target)
  const year = view?.moment.getFullYear()
  const yearly = skyGoal === 'sunset' || skyGoal === 'sunrise'
  const free = useMemo(
    () => (sky && at?.result && year && yearly
      ? freeText(view!.kind,
          sky.freeSunDates(at.place, at.result.horizon, view!.kind, year, target))
      : null),
    [sky, at, year, yearly, view?.kind, target],
  )
  if (!view || !disc || shownAt === null) return null

  return (
    <div className="flex flex-col gap-1 text-xs text-zinc-600">
      <label className="flex items-center gap-2">
        <span className="whitespace-nowrap">
          {dayLabel(new Date(shownAt))} {clock(new Date(shownAt))}
        </span>
        <input type="range" aria-label="Time of day" className="min-w-0 flex-1 accent-emerald-600"
          min={view.from} max={view.to} step={60_000} value={shownAt}
          onChange={(e) => setSkyAt(Number(e.target.value))} />
        <span className="whitespace-nowrap">
          {disc.altitude.toFixed(1)}° high, {Math.round(disc.azimuth) % 360}°
        </span>
      </label>
      {free && <p>{free} <span className="text-zinc-500">(skyline at most {target}°)</span></p>}
    </div>
  )
}
