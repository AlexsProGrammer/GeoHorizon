import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { StyleSpecification } from 'maplibre-gl'
import { nightPaints } from './mapStyle'
import { decodeView, encodeView, type SharedView } from './share'
import { DEFAULT_SETTINGS } from './defaults'
import { useMapStore } from '../store/useMapStore'

const style = JSON.parse(
  readFileSync(new URL('../../public/style.json', import.meta.url), 'utf8')) as StyleSpecification

/** 0 to 1, of the first colour in a paint value. */
const brightness = (value: unknown) => {
  const hex = /#([0-9a-f]{6})/i.exec(JSON.stringify(value))![1]
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2
}

describe('the night map', () => {
  const paints = nightPaints(style)
  const of = (layer: string, property: string) =>
    paints.find((p) => p.layer === layer && p.property === property)!

  it('covers every colour of the day style', () => {
    const count = JSON.stringify(style.layers).match(/"[a-z-]+-color":/g)!.length
    expect(paints).toHaveLength(count)
  })

  it('has a dark ground and bright names', () => {
    expect(brightness(of('background', 'background-color').night)).toBeLessThan(0.15)
    expect(brightness(of('places', 'text-color').night)).toBeGreaterThan(0.9)
    expect(brightness(of('places', 'text-halo-color').night)).toBeLessThan(0.1)
    expect(brightness(of('roads', 'line-color').day)).toBe(1)
  })

  it('keeps the expressions', () => {
    expect(of('landcover', 'fill-color').night).toEqual(
      expect.arrayContaining(['match', ['get', 'class']]))
  })
})

const view: SharedView = {
  ...DEFAULT_SETTINGS, searchMode: 'point', goal: 'sky', dataset: 'dem.tif',
  observer: [12.57, 47.96], vertices: null,
  skyGoal: 'planet', skyBody: 'Saturn', skyDate: '2026-12-31', skyTime: '21:30', skyTurned: false,
}

describe('goals in links', () => {
  it('keeps goal, body and date', () => {
    expect(decodeView(encodeView(view))).toMatchObject({
      skyGoal: 'planet', skyBody: 'Saturn', skyDate: '2026-12-31', skyTime: '21:30',
      skyTurned: false,
    })
  })

  it('reads an old link without them as before', () => {
    const old = decodeView('m=point&goal=sky&az=200&p=47.96,12.57')!
    expect(old).toMatchObject({ azimuth: 200, skyGoal: null, skyTurned: false })
    expect(old).not.toHaveProperty('skyDate')
  })

  it('leaves out bad values', () => {
    const bad = decodeView('m=point&sky=nova&body=Pluto&date=tomorrow&time=25:00')!
    expect(bad.skyGoal).toBeNull()
    for (const key of ['skyBody', 'skyDate', 'skyTime']) expect(bad).not.toHaveProperty(key)
  })
})

describe('turning the cone', () => {
  const state = () => useMapStore.getState()

  it('ends following the date, until asked again', () => {
    state().chooseSkyGoal('sunset')
    expect(state()).toMatchObject({
      skyGoal: 'sunset', goal: 'sky', fov: 20, targetAltitudeDeg: 0.5, panoramicMode: false,
      skyTurned: false,
    })
    state().set({ targetAltitudeDeg: 2, fov: 40 })
    expect(state().skyTurned).toBe(false)
    state().set({ azimuth: 100 })
    expect(state().skyTurned).toBe(true)
    state().set({ skyDate: '2027-01-01' })
    expect(state().skyTurned).toBe(true)
    state().followSky()
    expect(state()).toMatchObject({ skyTurned: false, fov: 20 })
  })

  it('rates all around for the stars, and drops the goal for a far view', () => {
    state().chooseSkyGoal('stars')
    expect(state()).toMatchObject({ panoramicMode: true, targetAltitudeDeg: 10 })
    state().set({ goal: 'far' })
    expect(state().skyGoal).toBeNull()
  })

  it('takes the direction of an opened link', () => {
    state().chooseSkyGoal('sunset')
    state().openView(decodeView('m=point&goal=sky&az=200')!)
    expect(state()).toMatchObject({ skyGoal: null, azimuth: 200, skyTurned: false })
  })
})
