import { describe, expect, it } from 'vitest'
import type { AzimuthStatus, HorizonEntry, PointView } from './api'
import { answerOf, answerText, coneEntries, farthestPoint, pointSummary } from './answer'
import type { View } from './skyline'

/** A full circle of rays; ``change(azimuth)`` overrides single ones. */
function result(change: (azimuth: number) => Partial<HorizonEntry> = () => ({})): PointView {
  const horizon = Array.from({ length: 720 }, (_, i): HorizonEntry => {
    const azimuth = i * 0.5
    const entry = {
      azimuth, angle_deg: 0, blocker_km: 2, checked_km: 100, kind: 1, farthest_km: 3,
      visible_km2: 0.01, ...change(azimuth),
    }
    // As the server does for the target of 2°.
    const status: AzimuthStatus = entry.angle_deg! > 2 ? 'blocked' : 'open'
    return { status, ...entry }
  })
  return {
    type: 'PointView', observer: [12.6, 47.9], ground_m: 500, eye_m: 501.8, relief_m: 35,
    summary: {} as PointView['summary'], horizon,
    samples: { type: 'FeatureCollection', features: [] },
    meta: {
      settings: {
        azimuth: 270, fov: 40, target_altitude_deg: 2, horizon_km: 100, radius_km: 10,
        tree_height: 25, building_height: 15,
      } as PointView['meta']['settings'],
      count: 0, display_spacing_m: 25, warnings: [],
      ground: { corners: [], metres_per_pixel: 20 },
    },
  } as PointView
}

const WEST: View = { azimuth: 270, fov: 40, target: 2 }
const between = (from: number, to: number) => (azimuth: number) => azimuth >= from && azimuth <= to
const wall = between(250, 252.5)
const forestAt250 = result((a) =>
  wall(a) ? { angle_deg: a === 250 ? 11 : 9, blocker_km: 0.04, kind: 2, assumed: true } : {})

const say = (point: PointView, view = WEST, goal: 'sky' | 'far' = 'sky') =>
  answerOf(point, view, goal)

describe('the rays of a cone', () => {
  it('includes both edges, also across north', () => {
    const { horizon } = result()
    expect(coneEntries(horizon, WEST).map((e) => e.azimuth).filter((_, i) => i % 80 === 0))
      .toEqual([250, 290])
    const north = coneEntries(horizon, { azimuth: 0, fov: 10 })
    expect([north[0].azimuth, north.at(-1)!.azimuth, north.length]).toEqual([355, 5, 21])
    expect(coneEntries(horizon, { azimuth: 90, fov: 360 })).toHaveLength(720)
  })
})

describe('the answer', () => {
  it('names what blocks a good place', () => {
    const answer = say(forestAt250)
    expect(answer.verdict).toBe('Good place for a sunset')
    expect(answer.value).toBe('93% open')
    expect(answer.sections).toBe('Blocked from 250° to 253° · free above 2° from 253° to 290°')
    expect(answer.obstacle).toBe('Highest obstacle: 11.0° at 250°, 40 m away (forest)')
    expect(answer.assumption).toBe('Assumes 25 m high trees.')
  })

  it('says all open and all blocked', () => {
    expect(say(result()).sections).toBe('Free above 2° across the whole view')
    expect(say(result(), { ...WEST, fov: 360 }).sections).toBe('Free above 2° in every direction')
    const blocked = say(result(() => ({ angle_deg: 5 })))
    expect(blocked.verdict).toBe('Mostly blocked')
    expect(blocked.value).toBe('0% open')
    expect(blocked.sections).toBe('Blocked across the whole view')
    expect(blocked.widest).toBe('none')
    expect(blocked.assumption).toBeNull()
  })

  it('joins a section across north', () => {
    const north = result((a) => (a >= 350 || a <= 10 ? { angle_deg: 9 } : {}))
    expect(say(north, { azimuth: 0, fov: 60, target: 2 }).sections).toBe(
      'Free above 2° from 330° to 350° · blocked from 350° to 10° · free above 2° from 10° to 30°')
    expect(say(north, { azimuth: 0, fov: 360, target: 2 }).sections).toBe(
      'Blocked from 350° to 10° · free above 2° from 10° to 350°')
  })

  it('gives the reason for too little data', () => {
    const unknown = result((a) =>
      a >= 270 ? { status: 'unknown', checked_km: 6, angle_deg: 0 } : {})
    const answer = say(unknown)
    expect(answer.verdict).toBe('Not enough data')
    expect(answer.value).toBe('49–100% open')
    expect(answer.reason).toBe('The elevation data ends too early in 51% of the view.')
    expect(answer.sections).toBe('Free above 2° from 250° to 270° · unknown from 270° to 290°')
    expect(answer.checked).toBe('6–100 km')
  })

  it('lists at most three sections', () => {
    const stripes = result((a) => (Math.floor((a - 250) / 8) % 2 ? { angle_deg: 9 } : {}))
    expect(say(stripes).sections).toMatch(/^Free .+ · blocked .+ · free .+ · and 3 more sections$/)
  })

  it('turns with the cone and the target', () => {
    expect(say(forestAt250, { ...WEST, azimuth: 90 }).verdict).toBe('Good place for a sunrise')
    expect(say(forestAt250, { ...WEST, azimuth: 180 }).verdict).toBe('Good place')
    expect(say(forestAt250, { ...WEST, target: 15 }).value).toBe('100% open')
  })

  it('adds up the visible ground of the cone', () => {
    // 81 rays of 0.01 km² are 80 half degrees wide; a 40° sector of 10 km is 34.9 km².
    const answer = say(result())
    expect(answer.visible).toBe('0.8 km² (2% of the circle)')
    expect(answer.widest).toBe('40°')
    expect(answer.farthest).toBe('3.0 km towards 250°')
    expect(answer.relief).toBe('35 m above the surroundings')
  })

  it('does not round small values away', () => {
    const near = say(result(() => ({ checked_km: 1.57, visible_km2: 0.00001 })))
    expect([near.visible, near.checked]).toEqual(['under 0.1 km² (0% of the circle)', '1.5 km'])
  })

  it('rates a far view by the average farthest point', () => {
    const far = say(result(() => ({ farthest_km: 8 })), WEST, 'far')
    expect([far.verdict, far.value]).toEqual(['Good far view', '8.0 km on average'])
  })

  it('is one text for exports', () => {
    expect(answerText(say(forestAt250))).toBe(
      'Good place for a sunset, 93% open. Blocked from 250° to 253° · free above 2° from 253° ' +
        'to 290°. Highest obstacle: 11.0° at 250°, 40 m away (forest). Assumes 25 m high trees.')
  })
})

describe('the values of a point', () => {
  it('are rated as the server rates them', () => {
    const summary = pointSummary(forestAt250, WEST)
    expect(summary).toMatchObject({
      score: 0.9259, score_min: 0.9259, score_max: 0.9259, worst_horizon_deg: 11,
      worst_azimuth: 250, checked_km: 100, view_distance_km: 3, visible_km2: 0.8,
      largest_blocked_deg: 3, ground_m: 500,
    })
  })

  it('finds the farthest point of the cone', () => {
    const point = result((a) => (a === 281 ? { farthest_km: 8.4 } : a === 100 ? { farthest_km: 9 } : {}))
    expect(farthestPoint(point, WEST)).toEqual({ azimuth: 281, km: 8.4 })
    expect(farthestPoint(result(() => ({ farthest_km: 0 })), WEST)).toBeNull()
  })
})
