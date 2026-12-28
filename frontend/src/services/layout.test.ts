import { readFileSync } from 'node:fs'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { advancedChanged, DEFAULT_SETTINGS } from './defaults'
import { uncoveredArea } from './geometry'
import { buildRequest } from './request'
import { decodeView, mapLink } from './share'
import { warningText } from './warnings'

describe('advanced settings', () => {
  it('knows when a value differs from the default', () => {
    expect(advancedChanged(DEFAULT_SETTINGS)).toBe(false)
    expect(advancedChanged({ ...DEFAULT_SETTINGS, treeHeight: 20 })).toBe(true)
    expect(advancedChanged({ ...DEFAULT_SETTINGS, hillShading: false })).toBe(true)
  })

  it('ignores the essential settings', () => {
    expect(advancedChanged({ ...DEFAULT_SETTINGS, azimuth: 90, fov: 100 })).toBe(false)
  })
})

it('opens an old link with the same request', () => {
  // As made by version 0.4.3.
  const link = 'm=point&goal=sky&d=dem.tif&az=300&fov=30&alt=5&r=12&hz=80&ds=40&gs=50' +
    '&th=25&bh=10&oh=2&pan=0&sb=1&sf=0&p=47.96000,12.59000'
  const request = buildRequest({
    ...DEFAULT_SETTINGS, searchMode: 'point', dataset: null, observer: null, searchPolygon: null,
    ...decodeView(link),
  })
  expect(request).toEqual({
    dataset: 'dem.tif', lng: 12.59, lat: 47.96, azimuth: 300, fov: 30, target_altitude_deg: 5,
    horizon_km: 80, radius_km: 12, observer_height: 2, tree_height: 25, building_height: 10,
    display_spacing_m: 40,
  })
})

it('links to a map website, except on touch devices', () => {
  expect(mapLink([12.59, 47.96], true)).toEqual({
    href: 'geo:47.96000,12.59000', label: 'Open in maps', external: false,
  })
  expect(mapLink([12.59, 47.96], false)).toEqual({
    href: 'https://www.openstreetmap.org/?mlat=47.96000&mlon=12.59000#map=16/47.96000/12.59000',
    label: 'Open in OpenStreetMap', external: true,
  })
})

describe('warning texts', () => {
  const warning = (params?: Record<string, unknown>) => ({
    code: 'HORIZON_DATA_LIMITED', message: 'Elevation data ends.', params,
  })

  it('says how far and where the data ends', () => {
    expect(warningText(warning({ min_checked_km: 9.4, azimuth: 271 }))).toBe(
      'Checked only 9 km towards the west. Mountains farther away may block the view. ' +
        'Add far terrain.',
    )
    expect(warningText(warning({ min_checked_km: 0.6 }))).toBe(
      'Checked only 0.6 km. Mountains farther away may block the view. Add far terrain.',
    )
  })

  it('keeps the message of an older server', () => {
    expect(warningText(warning())).toBe('Elevation data ends.')
  })
})

describe('area without obstacle data', () => {
  const square = (west: number, south: number, east: number, north: number) => ({
    type: 'Polygon' as const,
    coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  })
  const area = square(12, 47, 13, 48)
  const span = (result: ReturnType<typeof uncoveredArea>) => {
    const xs = result!.coordinates.flat(2).map((c) => c[0])
    return [Math.min(...xs), Math.max(...xs)]
  }

  it('is the whole area without any data', () => {
    expect(span(uncoveredArea(area, []))).toEqual([12, 13])
  })

  it('is the part outside the coverage', () => {
    const [west, east] = span(uncoveredArea(area, [square(11, 46, 12.5, 49)]))
    expect(west).toBeCloseTo(12.5, 1)
    expect(east).toBeCloseTo(13, 6)
  })

  it('is nothing for a covered area', () => {
    expect(uncoveredArea(area, [square(11, 46, 14, 49)])).toBeNull()
  })
})

it('has a valid map style with names', () => {
  const style = JSON.parse(readFileSync('public/style.json', 'utf8'))
  expect(validateStyleMin(style)).toEqual([])
  const ids = style.layers.map((layer: { id: string }) => layer.id)
  expect(ids.slice(-3)).toEqual(['road-names', 'peaks', 'places'])
})
