import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { AreaResult, ViewSummary } from './api'
import { explainBadResult } from './explain'
import {
  liveResult,
  nearestPosition,
  NO_ANGLE,
  rate,
  RAYS,
  sameView,
  summarizePosition,
  viewRays,
  type Layers,
} from './skyline'

interface Example {
  name: string
  angle_runs: [number, number][]
  azimuth: number
  fov: number
  target: number
  expected: Record<string, number | null>
}

const { examples } = JSON.parse(
  readFileSync(new URL('../../../backend/tests/skyline_examples.json', import.meta.url), 'utf8'),
) as { examples: Example[] }

/** The layers of positions, each given as runs of raw angles. */
function layers(...positions: [number, number][][]): Required<Layers> {
  const n = positions.length * RAYS
  const out = {
    angle: new Int16Array(n), blocker: new Uint16Array(n).fill(40),
    kind: new Uint8Array(n).fill(1), checked: new Uint16Array(n).fill(2000),
    farthest: new Uint16Array(n), visible: new Uint16Array(n),
  }
  positions.forEach((runs, p) => {
    let ray = p * RAYS
    for (const [value, count] of runs) out.angle.fill(value, ray, (ray += count))
    for (let i = 0; i < RAYS; i++) {
      out.farthest[p * RAYS + i] = i * 3
      out.visible[p * RAYS + i] = (i % 7) * 100
    }
  })
  return out
}

describe('the rating of the browser and the backend', () => {
  it.each(examples)('$name', ({ angle_runs, azimuth, fov, target, expected }) => {
    const data = layers(angle_runs)
    const view = { azimuth, fov, target }
    const summary = summarizePosition(data, 0, view) as unknown as Record<string, number | null>
    for (const [name, value] of Object.entries(expected)) {
      if (value === null) expect(summary[name], name).toBeNull()
      else expect(summary[name], name).toBeCloseTo(value, 1)
    }
    const ratings = rate(data.angle, 1, view)
    for (const [key, name] of [['score', 'score'], ['min', 'score_min'], ['max', 'score_max']] as const) {
      const value = expected[name]
      if (value === null) expect(ratings[key][0]).toBeNaN()
      else expect(ratings[key][0]).toBeCloseTo(value, 4)
    }
  })

  it('takes the rays inside the view, across north', () => {
    expect([...viewRays({ azimuth: 0, fov: 8 })]).toEqual([178, 179, 0, 1, 2])
    expect(viewRays({ azimuth: 123, fov: 360 })).toHaveLength(180)
  })

  it('rates many positions at once', () => {
    const data = layers([[0, 180]], [[900, 180]], [[NO_ANGLE, 180]])
    const { score } = rate(data.angle, 3, { azimuth: 90, fov: 40, target: 2 })
    expect([score[0], score[1]]).toEqual([1, 0])
    expect(score[2]).toBeNaN()
  })
})

const properties = (extra: Partial<ViewSummary> = {}): ViewSummary => ({
  score: 1, known_fraction: 1, mean_horizon_deg: 0, worst_horizon_deg: 0, worst_azimuth: 250,
  checked_km: 20, view_distance_km: 4, largest_blocked_deg: 0, ground_m: 500, eye_m: 501.8,
  ...extra,
})

function area(list: Partial<ViewSummary>[]): AreaResult {
  return {
    type: 'FeatureCollection',
    features: list.map((p, i) => ({
      type: 'Feature',
      properties: properties({ cell: i, ...p }),
      geometry: { type: 'Point', coordinates: [12.65, 47.85 + i * 0.0009] },
    })),
    best: [],
    best_view: [],
    meta: {
      settings: {
        azimuth: 270, fov: 40, target_altitude_deg: 2, radius_km: 10, grid_step_m: 50,
      } as AreaResult['meta']['settings'],
      count: list.length, skipped: {}, warnings: [],
      grid: { step_m: 50, cols: 1, rows: list.length, corners: [] },
      layers: { rays: 180, types: {} },
    },
  }
}

describe('the live result', () => {
  const requested = { azimuth: 270, fov: 40, target: 2 }

  it('is the answer of the server for the view that was asked for', () => {
    const result = area([{ score_range: [0.5, 1] }])
    expect(sameView(requested, result.meta.settings)).toBe(true)
    expect(liveResult(result, {}, requested)).toBe(result)
  })

  it('does not care about the direction of a full circle', () => {
    const settings = { ...area([{}]).meta.settings, fov: 360 }
    expect(sameView({ azimuth: 10, fov: 360, target: 2 }, settings)).toBe(true)
  })

  it('rates every position again for another view, without the height range', () => {
    const result = area([{ score_range: [0.5, 1], path_distance_m: 30 }, { ground_m: null, score: null }])
    const view = { azimuth: 90, fov: 40, target: 2 }
    const live = liveResult(result, layers([[900, 180]], [[NO_ANGLE, 180]]), view)!
    expect(live.features[0].properties).toMatchObject({
      score: 0, path_distance_m: 30, ground_m: 500, cell: 0,
    })
    expect(live.features[0].properties.score_range).toBeUndefined()
    expect(live.features[1].properties.score).toBeNull()
  })

  it('waits for the layers', () => {
    expect(liveResult(area([{}]), {}, { azimuth: 90, fov: 40, target: 2 })).toBeNull()
  })

  it('finds the position that was clicked, but not one far away', () => {
    const result = area([{}, {}])
    expect(nearestPosition(result, 12.65001, 47.8509)).toBe(1)
    expect(nearestPosition(result, 12.66, 47.85)).toBeNull()
  })
})

describe('why a result is bad', () => {
  const view = { azimuth: 0, fov: 40, target: 2 }

  it('names the share, what blocks, how far, and a height that helps', () => {
    // 4° high forest, 400 m away.
    const data = layers([[400, 180]], [[400, 180]])
    data.kind.fill(2)
    const text = explainBadResult(area([{ score: 0 }, { score: 0 }]), data, view)
    expect(text).toBe(
      '100% of the positions are blocked, mostly by forest about 400 m away. ' +
        'Try “Free above” 5°, or a larger area.',
    )
  })

  it('suggests no height that does not give more green', () => {
    const data = layers([[8000, 180]])
    data.kind.fill(3)
    expect(explainBadResult(area([{ score: 0 }]), data, view)).toBe(
      '100% of the positions are blocked, mostly by buildings about 400 m away. Try a larger area.',
    )
  })

  it('says nothing when a tenth is green', () => {
    expect(explainBadResult(area([{}]), layers([[0, 180]]), view)).toBeNull()
  })
})
