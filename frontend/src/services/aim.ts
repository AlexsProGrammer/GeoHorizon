/** Sky goals: their names, dates and words. No astronomy, which ``sky.ts`` loads on demand. */

export const SKY_GOAL_KINDS = [
  'sunset', 'sunrise', 'moonrise', 'moonset', 'planet', 'stars',
] as const
export type SkyGoal = (typeof SKY_GOAL_KINDS)[number]

export const PLANETS = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn'] as const
export type Planet = (typeof PLANETS)[number]
export type Body = 'Sun' | 'Moon' | Planet

export type EventKind = 'rise' | 'set'

/** The body of a goal and what it does; ``null`` for the stars. */
export function goalBody(goal: SkyGoal, planet: Planet): { body: Body; kind: EventKind } | null {
  if (goal === 'stars') return null
  if (goal === 'planet') return { body: planet, kind: 'set' }
  return {
    body: goal.startsWith('sun') ? 'Sun' : 'Moon',
    kind: goal.endsWith('rise') ? 'rise' : 'set',
  }
}

// ---- Dates, all in the time zone of the browser -----------------------------

const pad = (n: number) => String(n).padStart(2, '0')

export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

const parts = (day: string) => day.split('-').map(Number) as [number, number, number]

/** A day as it is, or ``days`` later. */
export function addDays(day: string, days: number): string {
  const [y, m, d] = parts(day)
  return isoDay(new Date(y, m - 1, d + days))
}

/** From midnight to midnight: 23 or 25 hours when the clocks change. */
export function dayRange(day: string): [Date, Date] {
  const [y, m, d] = parts(day)
  return [new Date(y, m - 1, d), new Date(y, m - 1, d + 1)]
}

export function atTime(day: string, time: string): Date {
  const [y, m, d] = parts(day)
  const [hours, minutes] = time.split(':').map(Number)
  return new Date(y, m - 1, d, hours, minutes)
}

const nearestMinute = (date: Date) => new Date(Math.round(date.getTime() / 60_000) * 60_000)

export function clock(date: Date): string {
  const rounded = nearestMinute(date)
  return `${pad(rounded.getHours())}:${pad(rounded.getMinutes())}`
}

export const dayLabel = (date: Date) =>
  date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export const timeZoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// ---- Words ------------------------------------------------------------------

export const bodyName = (body: Body) =>
  body === 'Sun' ? 'The sun' : body === 'Moon' ? 'The moon' : body

const OBSTACLES = ['the horizon', 'the hills', 'the forest', 'a building']

export const eventName = (body: 'Sun' | 'Moon', kind: EventKind) =>
  `${body.toLowerCase()}${kind}`

export interface Crossing {
  time: Date
  azimuth: number
  angle: number // height of the skyline there
  kind: number // what it is, as in the result
  unknown: boolean
  others: Date[] // where it also disappears, or appears, on the way
}

/** When the object disappears or appears behind the real skyline. */
export function crossingText(
  body: Body, kind: EventKind, crossing: Omit<Crossing, 'angle'>, official: Date | null,
): string {
  const verb = kind === 'set' ? 'disappears behind' : 'appears from behind'
  let text = `${bodyName(body)} ${verb} ${OBSTACLES[crossing.kind]} at ${clock(crossing.time)}`
  if (official && (body === 'Sun' || body === 'Moon')) {
    const minutes = Math.round(
      (nearestMinute(crossing.time).getTime() - nearestMinute(official).getTime()) / 60_000)
    const name = `the official ${eventName(body, kind)}`
    text += minutes === 0
      ? `, at the time of ${name}`
      : `, ${Math.abs(minutes)} minute${Math.abs(minutes) === 1 ? '' : 's'} ` +
        `${minutes < 0 ? 'before' : 'after'} ${name}`
  }
  return `${text}.`
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** ``free`` has three days of each month, from 1 January on. */
export function freeText(kind: EventKind, free: boolean[]): string {
  const name = kind === 'set' ? 'Sunset' : 'Sunrise'
  const months = MONTHS.map((_, i) => free.slice(3 * i, 3 * i + 3).filter(Boolean).length >= 2)
  if (months.every(Boolean)) return `${name} free all year.`
  if (!months.some(Boolean)) return `${name} never free.`
  const ranges = months.flatMap((isFree, from) => {
    if (!isFree || months[(from + 11) % 12]) return []
    let to = from
    while (months[(to + 1) % 12]) to = (to + 1) % 12
    return [from === to ? `in ${MONTHS[from]}` : `from ${MONTHS[from]} to ${MONTHS[to]}`]
  })
  return `${name} free ${ranges.join(' and ')}.`
}
