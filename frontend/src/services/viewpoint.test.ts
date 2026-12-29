import { readFileSync } from 'node:fs'
import { featureFilter, createExpression } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { validateXML } from 'xmllint-wasm'
import type { AreaResult, HorizonEntry, ViewSummary } from './api'
import { chartModel, describeHorizon, gripAt, turnedTo, widthTo, windowParts } from './chart'
import { areaSpots, toGeoJson, toGpx } from './export'
import { distanceM } from './geometry'
import { SKY_GOALS } from './presets'
import { areaFilter, goalCategory, SCORE_CATEGORY, type QualityVisibility } from './quality'
import { addFavourite, decodeView, encodeView, loadFavourites, type SharedView } from './share'
import { goalScore, rankSpots, reachesGreen } from './spots'

const summary = (extra: Partial<ViewSummary> = {}): ViewSummary => ({
  score: 1, known_fraction: 1, mean_horizon_deg: 0, worst_horizon_deg: 1, worst_azimuth: 270,
  checked_km: 100, view_distance_km: 5, largest_blocked_deg: 0, ground_m: 500, eye_m: 501.8,
  ...extra,
})

/** Positions 100 m apart along a line of longitude. */
function area(properties: Partial<ViewSummary>[], extra: Partial<AreaResult> = {}): AreaResult {
  return {
    type: 'FeatureCollection',
    features: properties.map((p, i) => ({
      type: 'Feature',
      properties: summary(p),
      geometry: { type: 'Point', coordinates: [12.65, 47.85 + i * 0.0009] },
    })),
    best: [],
    best_view: [],
    meta: {
      settings: { grid_step_m: 50, radius_km: 10 } as AreaResult['meta']['settings'],
      count: properties.length, skipped: {}, warnings: [],
      grid: { step_m: 50, cols: 1, rows: properties.length, corners: [] },
      layers: { rays: 180, types: {} },
    },
    ...extra,
  }
}

const NO_FILTERS = { minScore: null, maxBlockedDeg: null }

describe('ranked spots', () => {
  it('uses the list of the server for the goal', () => {
    const result = area([{}, {}], { best: [1], best_view: [0] })
    expect(rankSpots(result, 'sky', NO_FILTERS)).toEqual([1])
    expect(rankSpots(result, 'far', NO_FILTERS)).toEqual([0])
  })

  it('ranks the filtered positions, never closer than the minimum distance', () => {
    const result = area(Array.from({ length: 30 }, () => ({})))
    const chosen = rankSpots(result, 'sky', { minScore: 0.5, maxBlockedDeg: null })
    const at = chosen.map((i) => result.features[i].geometry.coordinates)
    for (const a of at) {
      for (const b of at) if (a !== b) expect(distanceM(a, b)).toBeGreaterThanOrEqual(200)
    }
    expect(chosen.slice(0, 3)).toEqual([0, 2, 4])
  })

  it('keeps the order of equal scores stable, lower horizon first', () => {
    const result = area([{ mean_horizon_deg: 2 }, {}, {}, { score: 0.5 }])
    result.features.forEach((f, i) => (f.geometry.coordinates = [12.65, 47.85 + i * 0.01]))
    expect(rankSpots(result, 'sky', { minScore: 0, maxBlockedDeg: null })).toEqual([1, 2, 0, 3])
  })

  it('handles fewer than ten positions and positions without a score', () => {
    const filters = { minScore: null, maxBlockedDeg: 180 }
    expect(rankSpots(area([{ score: null }, { score: null }]), 'sky', filters)).toEqual([])
    expect(rankSpots(area([{ score: null }, {}]), 'sky', filters)).toEqual([1])
  })

  it('leaves out positions with a large obstacle', () => {
    const result = area([{ largest_blocked_deg: 20 }, { largest_blocked_deg: 4 }])
    expect(rankSpots(result, 'sky', { minScore: null, maxBlockedDeg: 5 })).toEqual([1])
  })

  it('knows whether any spot is green', () => {
    expect(reachesGreen([0.69, null])).toBe(false)
    expect(reachesGreen([0.7])).toBe(true)
  })
})

const evaluate = (expression: unknown, properties: object) => {
  const parsed = createExpression(expression)
  if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join())
  return parsed.value.evaluate({ zoom: 12 }, { type: 'Point', properties } as never)
}

describe('goal', () => {
  // Blocked sky, but the landscape is visible to the radius.
  const spot = summary({ score: 0.1, view_distance_km: 9 })

  it('changes the colour of a result without new values', () => {
    expect(evaluate(goalCategory('sky', 10), spot)).toBe('red')
    expect(evaluate(goalCategory('far', 10), spot)).toBe('green')
    expect(goalScore(spot, 'far', 10)).toBe(0.9)
  })

  it('uses the same thresholds for the view distance', () => {
    for (const [km, colour] of [[2.9, 'red'], [3, 'yellow'], [6.9, 'yellow'], [7, 'green']]) {
      expect(evaluate(goalCategory('far', 10), { ...spot, view_distance_km: km })).toBe(colour)
    }
    expect(evaluate(goalCategory('far', 10), { ground_m: null })).toBe('grey')
    expect(goalScore(summary({ ground_m: null }), 'far', 10)).toBeNull()
  })

  it('filters map dots by open share and obstacle width', () => {
    const visible: QualityVisibility = { green: true, yellow: true, red: true, grey: true }
    const filter = featureFilter(
      areaFilter(SCORE_CATEGORY, visible, { minScore: 0.5, maxBlockedDeg: 10 }),
    )
    const shows = (properties: Partial<ViewSummary>) =>
      filter.filter({ zoom: 12 }, { type: 1, properties: summary(properties) } as never)
    expect(shows({})).toBe(true)
    expect(shows({ score: 0.4 })).toBe(false)
    expect(shows({ score: null })).toBe(false)
    expect(shows({ largest_blocked_deg: 11 })).toBe(false)
    expect(shows({ largest_blocked_deg: null })).toBe(false)
  })

  it('offers presets that keep the direction of view', () => {
    for (const preset of SKY_GOALS) expect(preset.settings).not.toHaveProperty('azimuth')
  })
})

/** Rays from ``from`` in steps of 1°, with one angle per ray. */
const horizon = (from: number, angles: (number | null)[], target = 2): HorizonEntry[] =>
  angles.map((angle, i) => ({
    azimuth: (from + i) % 360,
    angle_deg: angle,
    blocker_km: 1.2,
    checked_km: 100,
    status: angle === null ? 'unknown' : angle > target ? 'blocked' : 'open',
    kind: 1,
    farthest_km: 1,
    visible_km2: 0,
  }))

const flat = (count: number, angle = 0) => Array<number>(count).fill(angle)

describe('horizon chart', () => {
  it('labels a part of the circle across north', () => {
    const model = chartModel(horizon(340, flat(41)), 2, 340, 41)
    const north = model.ticks.find((t) => t.label === 'N')!
    expect(north.offset).toBe(20)
    expect(model.ticks.every((t) => t.offset >= 0 && t.offset <= model.span)).toBe(true)
  })

  it('labels the four directions of the circle', () => {
    const labels = chartModel(horizon(0, flat(360)), 2, 90, 360).ticks.map((t) => t.label)
    expect(labels).toEqual(expect.arrayContaining(['N', 'E', 'S', 'W']))
  })

  it('has room for negative angles and the target', () => {
    const model = chartModel(horizon(250, [-4.2, -0.5, null]), 10, 0, 360)
    expect(model.yMin).toBeLessThanOrEqual(-5)
    expect(model.yMax).toBeGreaterThanOrEqual(12)
  })

  it('splits a window over the edge of the chart', () => {
    const model = { left: 90, span: 360 }
    expect(windowParts(model, 270, 40)).toEqual([[160, 200]])
    expect(windowParts(model, 90, 40)).toEqual([[340, 360], [0, 20]])
    expect(windowParts({ left: 240, span: 60 }, 270, 40)).toEqual([[10, 50]])
  })

  it('knows what a drag takes hold of', () => {
    const model = chartModel(horizon(0, flat(360)), 2, 90, 360)
    const view = { azimuth: 270, fov: 40 }
    // 2 pixels per degree: the window is from 160 to 200 degrees.
    expect(gripAt(model, view, 161, 2, 50)).toBe('left')
    expect(gripAt(model, view, 199, 2, 50)).toBe('right')
    expect(gripAt(model, view, 180, 2, 50)).toBe('move')
    expect(gripAt(model, view, 180, 2, 3)).toBe('target')
    expect(gripAt(model, view, 40, 2, 50)).toBeNull()
    expect(gripAt(model, { azimuth: 270, fov: 360 }, 180, 2, 50)).toBeNull()
  })

  it('turns and widens the cone by dragging', () => {
    expect(turnedTo(350, 100, 130)).toBe(20)
    expect(widthTo(270, 300)).toBe(60)
    expect(widthTo(0, 351)).toBe(20)
    expect(widthTo(270, 271)).toBe(10)
  })

  it('describes open and blocked parts', () => {
    expect(describeHorizon(horizon(250, [...flat(34), ...flat(7, 5)]))).toBe(
      'Open from 250° to 284°, blocked from 284° to 290° by terrain or an obstacle 1.2 km away.',
    )
  })

  it('describes unknown parts', () => {
    expect(describeHorizon(horizon(90, [0, 0, null, null]))).toBe(
      'Open from 90° to 92°, unknown from 92° to 93°.',
    )
  })

  it('joins a section across north on a panorama', () => {
    const angles = [...flat(10, 5), ...flat(340), ...flat(10, 5)]
    expect(describeHorizon(horizon(0, angles))).toBe(
      'Blocked from 350° to 10° by terrain or an obstacle 1.2 km away, open from 10° to 350°.',
    )
    expect(describeHorizon(horizon(0, flat(360)))).toBe('Open all around.')
  })
})

const view: SharedView = {
  searchMode: 'area', goal: 'far', dataset: 'dem & more.tif', observer: null,
  vertices: [[12.6, 47.8], [12.7, 47.8], [12.7, 47.9]],
  azimuth: 0, fov: 40, panoramicMode: false, targetAltitudeDeg: 0.5, horizonKm: 100,
  radiusKm: 10, observerHeight: 1.8, treeHeight: 0, buildingHeight: 15,
  gridStepM: 50, skipBuildingsWater: false, skipDenseForest: true, maxPathDistanceM: 100,
  skyGoal: null, skyBody: 'Jupiter', skyDate: '2026-12-29', skyTime: '22:00', skyTurned: false,
}

describe('links and favourites', () => {
  it('restores a shared view', () => {
    // Without a goal its body, date and time are not in the link.
    const { observer: _, skyBody: _b, skyDate: _d, skyTime: _t, ...expected } = view
    expect(decodeView(`#${encodeView(view)}`)).toEqual(expected)
  })

  it('restores a position', () => {
    const point = { ...view, searchMode: 'point' as const, observer: [12.65061, 47.84367] }
    expect(decodeView(encodeView(point as SharedView))?.observer).toEqual([12.65061, 47.84367])
  })

  it('keeps values from a link inside the input ranges', () => {
    const decoded = decodeView('m=point&r=9999&alt=abc&p=200,500&mp=-1&a=1,2;x')!
    expect(decoded.radiusKm).toBe(50)
    expect(decoded).not.toHaveProperty('targetAltitudeDeg')
    expect(decoded).not.toHaveProperty('observer')
    expect(decoded).not.toHaveProperty('vertices')
    expect(decoded.maxPathDistanceM).toBeNull()
    expect(decodeView('#section')).toBeNull()
  })

  it('replaces a favourite of the same name and survives damaged storage', () => {
    const list = addFavourite([{ name: 'Hill', view: 'a' }], { name: 'Hill', view: 'b' })
    expect(list).toEqual([{ name: 'Hill', view: 'b' }])
    expect(loadFavourites({ getItem: () => '{oops', setItem: () => {} })).toEqual([])
    expect(loadFavourites({ getItem: () => '[1,null]', setItem: () => {} })).toEqual([])
  })
})

describe('export', () => {
  const schema = readFileSync(new URL('../../test-fixtures/gpx-1.1.xsd', import.meta.url), 'utf8')
  const validate = (xml: string) =>
    validateXML({ xml: [{ fileName: 'spots.gpx', contents: xml }], schema: [schema] })
  const spots = areaSpots(area([{}, { score: null, ground_m: null }]), [0, 1])

  it('writes GPX that matches the 1.1 schema', async () => {
    const xml = toGpx([...spots, { ...spots[0], name: '<Hill> & "lake"' }], 'sky', 10)
    const report = await validate(xml)
    expect(report.errors).toEqual([])
    expect(report.valid).toBe(true)
    expect(xml.match(/<wpt /g)).toHaveLength(3)
  })

  it('writes valid GPX without spots, and the schema check rejects broken files', async () => {
    expect((await validate(toGpx([], 'far', 10))).valid).toBe(true)
    const broken = toGpx(spots, 'sky', 10).replace('<ele>', '<height>').replace('</ele>', '</height>')
    expect((await validate(broken)).valid).toBe(false)
  })

  it('writes GeoJSON with the results', () => {
    const data = JSON.parse(toGeoJson(spots))
    expect(data.features[0].properties).toMatchObject({ name: 'Spot 1', score: 1 })
    expect(data.features[0].geometry.coordinates).toEqual([12.65, 47.85])
  })
})
