/**
 * Where the sun, moon and planets are, and when the skyline hides them. Loaded only
 * when a sky goal is chosen. Azimuths are from true north, altitudes include
 * refraction, like the horizon angles of the engine.
 */

import {
  Body as AstroBody, Equator, Horizon, Observer as AstroObserver, SearchRiseSet,
} from 'astronomy-engine'
import {
  atTime, bodyName, clock, dayRange, goalBody,
  type Body, type Crossing, type EventKind, type Planet, type SkyGoal,
} from './aim'

export interface Observer {
  lat: number
  lng: number
  elevation: number // of the eye, in metres
}

export interface SkyPoint {
  time: number // ms
  azimuth: number
  altitude: number // of the centre
  radius: number // of the disc, in degrees; 0 for a planet
}

/** One entry per ray, evenly around the circle from north. */
export type SkyHorizon = { angle_deg: number | null; kind: number; status?: string }[]

/** Apparent radius of the sun and the moon. */
export const DISC_DEG = 0.27
const radiusOf = (body: Body) => (body === 'Sun' || body === 'Moon' ? DISC_DEG : 0)

const astronomyObserver = ({ lat, lng, elevation }: Observer) =>
  new AstroObserver(lat, lng, elevation)

export function position(body: Body, observer: Observer, time: Date) {
  const at = astronomyObserver(observer)
  const { ra, dec } = Equator(AstroBody[body], time, at, true, true)
  const { azimuth, altitude } = Horizon(time, at, ra, dec, 'normal')
  return { azimuth, altitude }
}

const search = (body: Body, kind: EventKind, observer: Observer, from: Date, days: number) =>
  SearchRiseSet(
    AstroBody[body], astronomyObserver(observer), kind === 'rise' ? 1 : -1, from, days,
  )?.date ?? null

/** The official rise or set over a flat horizon; ``null`` if there is none that day. */
export function event(body: Body, kind: EventKind, observer: Observer, day: string): Date | null {
  const [from, to] = dayRange(day)
  const found = search(body, kind, observer, from, (to.getTime() - from.getTime()) / 86_400_000)
  return found && found < to ? found : null
}

export const nextEvent = (body: Body, kind: EventKind, observer: Observer, after: Date) =>
  search(body, kind, observer, after, 400)

export function path(
  body: Body, observer: Observer, from: Date, to: Date, stepMinutes: number,
): SkyPoint[] {
  const points: SkyPoint[] = []
  // On whole minutes, so that the marks of the chart fall on round times.
  const start = Math.floor(from.getTime() / 60_000) * 60_000
  for (let time = start; time <= to.getTime(); time += stepMinutes * 60_000) {
    points.push({ time, ...position(body, observer, new Date(time)), radius: radiusOf(body) })
  }
  return points
}

const HOUR = 3_600_000

/**
 * The part of the path in which the skyline can hide or show the object: long
 * before an official set, and long after an official rise.
 */
export function windowPath(
  body: Body, observer: Observer, kind: EventKind, official: Date, stepMinutes = 1,
): SkyPoint[] {
  const [before, after] = kind === 'set' ? [12, 3] : [3, 12]
  return path(body, observer, new Date(official.getTime() - before * HOUR),
    new Date(official.getTime() + after * HOUR), stepMinutes)
}

const normalise = (azimuth: number) => ((azimuth % 360) + 360) % 360

/** The skyline at any direction, between two rays. Missing data counts as flat. */
function skylineAt(horizon: SkyHorizon, azimuth: number) {
  const at = (normalise(azimuth) / 360) * horizon.length
  const low = Math.floor(at)
  const part = at - low
  const [a, b] = [horizon[low % horizon.length], horizon[(low + 1) % horizon.length]]
  const nearest = part < 0.5 ? a : b
  return {
    angle: (a.angle_deg ?? 0) * (1 - part) + (b.angle_deg ?? 0) * part,
    kind: nearest.kind,
    unknown: nearest.angle_deg === null || nearest.status === 'unknown',
  }
}

function between(a: SkyPoint, b: SkyPoint, part: number): SkyPoint {
  // The short way around north.
  const turn = normalise(b.azimuth - a.azimuth + 180) - 180
  return {
    time: a.time + (b.time - a.time) * part,
    azimuth: normalise(a.azimuth + turn * part),
    altitude: a.altitude + (b.altitude - a.altitude) * part,
    radius: a.radius,
  }
}

/** How far the upper edge is above the skyline. */
const above = (point: SkyPoint, horizon: SkyHorizon) =>
  point.altitude + point.radius - skylineAt(horizon, point.azimuth).angle

/**
 * The last disappearance for "set", the first appearance for "rise"; hills with
 * gaps give more than one. ``null`` if the path never crosses the skyline that way.
 */
export function skylineCrossing(
  points: SkyPoint[], horizon: SkyHorizon, kind: EventKind,
): Crossing | null {
  const found: SkyPoint[] = []
  let visible = points.length > 0 && above(points[0], horizon) > 0
  for (let i = 1; i < points.length; i++) {
    const now = above(points[i], horizon) > 0
    if (now !== visible && now === (kind === 'rise')) {
      const [a, b] = [points[i - 1], points[i]]
      let [low, high] = [0, 1]
      while ((high - low) * (b.time - a.time) > 500) {
        const middle = (low + high) / 2
        if ((above(between(a, b, middle), horizon) > 0) === now) high = middle
        else low = middle
      }
      found.push(between(a, b, high))
    }
    visible = now
  }
  if (!found.length) return null
  const chosen = kind === 'set' ? found.pop()! : found.shift()!
  const { kind: what, unknown } = skylineAt(horizon, chosen.azimuth)
  return {
    time: new Date(chosen.time),
    azimuth: chosen.azimuth,
    angle: chosen.altitude + chosen.radius,
    kind: what,
    unknown,
    others: found.map((p) => new Date(p.time)),
  }
}

/**
 * What happens next: a visible object disappears, a hidden one appears. ``points``
 * begin now.
 */
export function nextCrossing(points: SkyPoint[], horizon: SkyHorizon) {
  if (!points.length) return null
  const kind: EventKind = above(points[0], horizon) > 0 ? 'set' : 'rise'
  const crossing = skylineCrossing(points, horizon, kind)
  return crossing && { kind, crossing }
}

export interface SkyAim {
  azimuth: number | null // ``null``: leave the cone as it is
  target?: number // only for a planet
  moment: Date | null
  problem: string | null
  next: Date | null // when it works again
}

/** Where to look for a goal, with the direction of the official rise or set. */
export function skyAim(
  goal: SkyGoal, planet: Planet, observer: Observer, date: string, time: string,
): SkyAim {
  const none: SkyAim = { azimuth: null, moment: null, problem: null, next: null }
  const what = goalBody(goal, planet)
  if (!what) return none
  const { body, kind } = what

  if (goal === 'planet') {
    const moment = atTime(date, time)
    const { azimuth, altitude } = position(body, observer, moment)
    if (altitude <= 0) {
      const rise = nextEvent(body, 'rise', observer, moment)
      return {
        ...none,
        moment,
        problem: `${body} is below the horizon at ${clock(moment)}.`,
        // High enough to be seen.
        next: rise && new Date(rise.getTime() + HOUR / 2),
      }
    }
    return {
      ...none,
      moment,
      azimuth: Math.round(azimuth) % 360,
      target: Math.min(45, Math.max(0, Math.round((altitude - 1) * 2) / 2)),
    }
  }

  const moment = event(body, kind, observer, date)
  if (!moment) {
    return {
      ...none,
      problem: `${bodyName(body)} does not ${kind} on this day here.`,
      next: nextEvent(body, kind, observer, dayRange(date)[1]),
    }
  }
  return {
    ...none,
    moment,
    azimuth: Math.round(position(body, observer, moment).azimuth) % 360,
  }
}

/** For the 1st, 11th and 21st of each month: does the sun cross a low enough skyline? */
export function freeSunDates(
  observer: Observer, horizon: SkyHorizon, kind: EventKind, year: number, maxDeg: number,
): boolean[] {
  return Array.from({ length: 36 }, (_, i) => {
    const day = `${year}-${String(Math.floor(i / 3) + 1).padStart(2, '0')}-${['01', '11', '21'][i % 3]}`
    const official = event('Sun', kind, observer, day)
    if (!official) return false
    // Coarser steps are enough to know which hill it is.
    const crossing = skylineCrossing(
      windowPath('Sun', observer, kind, official, 4), horizon, kind)
    return crossing !== null && crossing.angle <= maxDeg + 0.05
  })
}

/** Directions of sunrise and sunset on the longest and shortest day of the year. */
export function solstices(observer: Observer, year: number) {
  return (['rise', 'set'] as const).flatMap((kind) =>
    [`${year}-06-21`, `${year}-12-21`].flatMap((day) => {
      const at = event('Sun', kind, observer, day)
      return at ? [{ kind, day, azimuth: position('Sun', observer, at).azimuth }] : []
    }))
}
