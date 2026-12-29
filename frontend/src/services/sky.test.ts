import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { addDays, atTime, crossingText, dayRange, freeText } from './aim'
import {
  event, freeSunDates, nextEvent, path, position, skyAim, skylineCrossing, windowPath,
  type Observer, type SkyHorizon, type SkyPoint,
} from './sky'

const zone = process.env.TZ
beforeAll(() => void (process.env.TZ = 'UTC'))
afterAll(() => void (process.env.TZ = zone))

const place = (lat: number, lng: number): Observer => ({ lat, lng, elevation: 0 })
const GREENWICH = place(51.48, 0)
const SYDNEY = place(-33.87, 151.21)
const NEW_YORK = place(40.71, -74.01)
const TRAUNREUT = place(47.96, 12.59)
const SVALBARD = place(78.2, 15.6)

const utc = (day: string, time: string) => new Date(`${day}T${time}:00Z`)
const minutes = (a: Date, b: Date) => Math.abs(a.getTime() - b.getTime()) / 60_000

/**
 * Rise and set times (UT): U.S. Naval Observatory, aa.usno.navy.mil/api/rstt/oneday.
 * Azimuths at those minutes: JPL Horizons, observer table, quantity 4, refracted,
 * site at 0 m. Both read on 2026-12-29.
 */
const PUBLISHED = [
  [GREENWICH, 'Sun', 'rise', '2026-06-21', '03:43', 48.983],
  [GREENWICH, 'Sun', 'set', '2026-06-21', '20:21', 311.089],
  [GREENWICH, 'Moon', 'rise', '2026-06-21', '11:40', 89.942],
  [SYDNEY, 'Sun', 'set', '2026-09-05', '07:40', 277.551],
  [SYDNEY, 'Sun', 'rise', '2026-09-05', '20:07', 82.701],
  [SYDNEY, 'Moon', 'rise', '2026-09-05', '16:25', 55.587],
  [NEW_YORK, 'Sun', 'rise', '2027-01-15', '12:18', 117.559],
  [NEW_YORK, 'Sun', 'set', '2027-01-15', '21:53', 242.514],
  [NEW_YORK, 'Moon', 'set', '2027-01-15', '04:50', 283.962],
] as const

/** The same angle everywhere, one ray every 2 degrees. */
const skyline = (angle: (azimuth: number) => number | null): SkyHorizon =>
  Array.from({ length: 180 }, (_, i) => ({ angle_deg: angle(i * 2), kind: 1 }))
const FLAT = skyline(() => 0)

/** A point that sinks steadily while moving from 200° to 300°, 10° to -10°. */
const sinking: SkyPoint[] = Array.from({ length: 101 }, (_, i) => ({
  time: i * 60_000, azimuth: 200 + i, altitude: 10 - i * 0.2, radius: 0,
}))

describe('published times and directions', () => {
  it.each(PUBLISHED)('%o %s %s on %s', (observer, body, kind, day, time, azimuth) => {
    const published = utc(day, time)
    expect(minutes(event(body, kind, observer, day)!, published)).toBeLessThanOrEqual(1)
    expect(Math.abs(position(body, observer, published).azimuth - azimuth)).toBeLessThan(0.2)
  })

  it('gives the altitude of a planet with refraction', () => {
    // JPL Horizons, Jupiter from Greenwich.
    const jupiter = position('Jupiter', GREENWICH, utc('2026-06-21', '20:00'))
    expect(jupiter.azimuth).toBeCloseTo(283.11, 0)
    expect(Math.abs(jupiter.altitude - 16.53)).toBeLessThan(0.1)
  })
})

describe('days without an event', () => {
  it('has no sunset far north in June, and says so', () => {
    expect(event('Sun', 'set', SVALBARD, '2026-06-21')).toBeNull()
    const aim = skyAim('sunset', 'Jupiter', SVALBARD, '2026-06-21', '22:00')
    expect(aim.azimuth).toBeNull()
    expect(aim.problem).toBe('The sun does not set on this day here.')
    expect(aim.next!.getTime()).toBeGreaterThan(utc('2026-08-01', '00:00').getTime())
  })

  it('finds a day without moonset each month, and the next one', () => {
    const days = Array.from({ length: 30 }, (_, i) => addDays('2026-06-01', i))
    const without = days.filter((day) => !event('Moon', 'set', TRAUNREUT, day))
    expect(without.length).toBeGreaterThanOrEqual(1)
    expect(without.length).toBeLessThanOrEqual(2)
    const next = nextEvent('Moon', 'set', TRAUNREUT, dayRange(without[0])[1])!
    expect(minutes(next, dayRange(without[0])[1])).toBeLessThan(26 * 60)
  })
})

describe('the aim of a goal', () => {
  it('turns to where the sun sets on that day', () => {
    const aim = skyAim('sunset', 'Jupiter', GREENWICH, '2026-06-21', '22:00')
    expect(aim.azimuth).toBe(311)
    expect(aim.problem).toBeNull()
  })

  it('looks just below a planet', () => {
    const aim = skyAim('planet', 'Jupiter', GREENWICH, '2026-06-21', '20:00')
    expect(aim.azimuth).toBe(283)
    expect(aim.target).toBe(15.5)
  })

  it('suggests a later time for a planet below the horizon', () => {
    const aim = skyAim('planet', 'Jupiter', GREENWICH, '2026-06-21', '23:30')
    expect(aim.azimuth).toBeNull()
    expect(aim.problem).toBe('Jupiter is below the horizon at 23:30.')
    expect(position('Jupiter', GREENWICH, aim.next!).altitude).toBeGreaterThan(0)
  })
})

describe('crossing the skyline', () => {
  const official = () => event('Sun', 'set', TRAUNREUT, '2026-06-21')!
  const crossing = (horizon: SkyHorizon) =>
    skylineCrossing(windowPath('Sun', TRAUNREUT, 'set', official()), horizon, 'set')

  it('is the official time over a flat horizon', () => {
    expect(minutes(crossing(FLAT)!.time, official())).toBeLessThan(1)
    const rise = event('Sun', 'rise', TRAUNREUT, '2026-06-21')!
    const up = skylineCrossing(windowPath('Sun', TRAUNREUT, 'rise', rise), FLAT, 'rise')!
    expect(minutes(up.time, rise)).toBeLessThan(1)
  })

  it('comes earlier behind a ridge', () => {
    const early = crossing(skyline(() => 5))!
    expect(official().getTime() - early.time.getTime()).toBeGreaterThan(30 * 60_000)
    expect(early.kind).toBe(1)
  })

  it('gives the last disappearance of two hills with a gap, and lists the first', () => {
    // Hills at 220-240° and 260-300°; the point disappears into both.
    const hills = skyline((a) => (a >= 220 && a <= 240) || (a >= 260 && a <= 300) ? 20 : -20)
    const last = skylineCrossing(sinking, hills, 'set')!
    expect(last.azimuth).toBeGreaterThan(258)
    expect(last.azimuth).toBeLessThan(261)
    expect(last.others).toHaveLength(1)
    expect(skylineCrossing(sinking, hills, 'rise')!.azimuth).toBeGreaterThan(240)
  })

  it('interpolates between rays and narrows the moment to a second', () => {
    // 10 - 0.2 * t = 0 after 50 minutes.
    expect(skylineCrossing(sinking, FLAT, 'set')!.time.getTime() / 1000).toBeCloseTo(3000, 0)
  })

  it('uses the upper edge of the disc', () => {
    const disc = sinking.map((p) => ({ ...p, radius: 0.27 }))
    expect(skylineCrossing(disc, FLAT, 'set')!.time.getTime() / 60_000).toBeCloseTo(51.35, 1)
  })

  it('has none if the object never gets above the skyline', () => {
    expect(skylineCrossing(sinking, skyline(() => 30), 'set')).toBeNull()
    expect(skylineCrossing(sinking, skyline(() => 30), 'rise')).toBeNull()
  })

  it('says when the data is missing there', () => {
    const missing = skylineCrossing(sinking, skyline(() => null), 'set')!
    expect(missing.unknown).toBe(true)
  })

  it('is told in words', () => {
    const at = { time: utc('2026-06-21', '18:29'), azimuth: 300, kind: 2, unknown: false, others: [] }
    expect(crossingText('Sun', 'set', at, utc('2026-06-21', '18:41'))).toBe(
      'The sun disappears behind the forest at 18:29, 12 minutes before the official sunset.')
    expect(crossingText('Moon', 'rise', { ...at, kind: 1 }, utc('2026-06-21', '18:28'))).toBe(
      'The moon appears from behind the hills at 18:29, 1 minute after the official moonrise.')
  })
})

describe('the path', () => {
  it('falls on whole minutes, wherever it starts', () => {
    const points = path('Sun', TRAUNREUT, new Date('2026-06-21T18:00:37Z'),
      new Date('2026-06-21T19:00:00Z'), 1)
    expect(points.every((p) => p.time % 60_000 === 0)).toBe(true)
  })
})

describe('the whole year', () => {
  it('is free all year over a flat horizon, and never behind a wall', () => {
    expect(freeText('set', freeSunDates(TRAUNREUT, FLAT, 'set', 2026, 0.5))).toBe(
      'Sunset free all year.')
    const wall = skyline(() => 80)
    expect(freeText('set', freeSunDates(TRAUNREUT, wall, 'set', 2026, 0.5))).toBe(
      'Sunset never free.')
  })

  it('names the months when a hill is only in the way in winter', () => {
    const south = skyline((a) => (a > 180 && a < 265 ? 8 : 0))
    expect(freeText('set', freeSunDates(TRAUNREUT, south, 'set', 2026, 0.5))).toBe(
      'Sunset free from April to September.')
  })

  it('joins months across the new year', () => {
    const months = (...free: number[]) =>
      Array.from({ length: 36 }, (_, i) => free.includes(Math.floor(i / 3) + 1))
    expect(freeText('rise', months(11, 12, 1, 2))).toBe('Sunrise free from November to February.')
    expect(freeText('rise', months(3, 9, 10))).toBe(
      'Sunrise free in March and from September to October.')
  })
})

describe('time change days', () => {
  beforeAll(() => void (process.env.TZ = 'Europe/Berlin'))
  afterAll(() => void (process.env.TZ = 'UTC'))

  it.each([['2026-03-29', 23], ['2026-10-25', 25]] as const)('%s has %i hours', (day, hours) => {
    const [from, to] = dayRange(day)
    expect((to.getTime() - from.getTime()) / 3_600_000).toBe(hours)
    const set = event('Sun', 'set', TRAUNREUT, day)!
    expect(set.getTime()).toBeGreaterThan(from.getTime())
    expect(set.getTime()).toBeLessThan(to.getTime())
    expect(path('Sun', TRAUNREUT, from, to, 60)).toHaveLength(hours + 1)
    expect(addDays(day, 1)).not.toBe(day)
    expect(atTime(day, '12:00').getHours()).toBe(12)
  })
})
