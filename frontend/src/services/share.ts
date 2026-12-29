/** Settings and position in a link. */

import { PLANETS, SKY_GOAL_KINDS, type Planet, type SkyGoal } from './aim'
import type { Goal } from './quality'
import type { SearchMode, SharedTarget, Settings } from './request'

/** Limits of the inputs; values from a link are kept inside them. */
export const RANGES = {
  azimuth: { min: 0, max: 359, step: 1 },
  fov: { min: 10, max: 355, step: 5 },
  targetAltitudeDeg: { min: 0, max: 45, step: 0.5 },
  radiusKm: { min: 1, max: 50, step: 1 },
  horizonKm: { min: 5, max: 200, step: 5 },
  gridStepM: { min: 10, max: 500, step: 10 },
  treeHeight: { min: 0, max: 100, step: 1 },
  buildingHeight: { min: 0, max: 100, step: 1 },
  observerHeight: { min: 0, max: 500, step: 0.1 },
} as const

export type NumberSetting = keyof typeof RANGES

const KEYS: Record<NumberSetting, string> = {
  azimuth: 'az', fov: 'fov', targetAltitudeDeg: 'alt', radiusKm: 'r', horizonKm: 'hz',
  gridStepM: 'gs', treeHeight: 'th', buildingHeight: 'bh',
  observerHeight: 'oh',
}

export interface SharedView extends Settings {
  searchMode: SearchMode
  goal: Goal
  dataset: string | null
  observer: [number, number] | null // lng, lat
  vertices: [number, number][] | null // corners of the search area
  sightTarget?: SharedTarget | null // of "See a target"
  sightHeight?: number // above its ground
  skyGoal: SkyGoal | null
  skyBody: Planet // of the planet goal
  skyDate: string // 'YYYY-MM-DD'
  skyTime: string // 'HH:MM', of the planet goal
  skyTurned: boolean // the direction was changed by hand
}

const MAX_VERTICES = 500
const MAX_TARGET_HEIGHT = 500

const position = ([lng, lat]: [number, number]) => `${lat.toFixed(5)},${lng.toFixed(5)}`

function parsePosition(text: string): [number, number] | null {
  const [lat, lng, ...rest] = text.split(',').map(Number)
  const valid = !rest.length && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  return valid ? [lng, lat] : null
}

export function encodeView(view: SharedView): string {
  const params = new URLSearchParams({ m: view.searchMode, goal: view.goal })
  if (view.dataset) params.set('d', view.dataset)
  for (const [name, key] of Object.entries(KEYS)) {
    params.set(key, String(view[name as NumberSetting]))
  }
  params.set('pan', view.panoramicMode ? '1' : '0')
  params.set('sb', view.skipBuildingsWater ? '1' : '0')
  params.set('sf', view.skipDenseForest ? '1' : '0')
  if (view.maxPathDistanceM !== null) params.set('mp', String(view.maxPathDistanceM))
  if (view.skyGoal) {
    params.set('sky', view.skyGoal)
    params.set('date', view.skyDate)
    if (view.skyGoal === 'planet') {
      params.set('body', view.skyBody)
      params.set('time', view.skyTime)
    }
    if (view.skyTurned) params.set('turned', '1')
  }
  if (view.searchMode === 'point' && view.observer) params.set('p', position(view.observer))
  if (view.searchMode === 'sight' && view.sightTarget) {
    params.set('tp', position([view.sightTarget.lng, view.sightTarget.lat]))
    params.set('ta', String(view.sightHeight ?? 0))
    if (view.sightTarget.summit) params.set('sm', '1')
    if (view.sightTarget.name) params.set('tn', view.sightTarget.name)
  }
  if (view.searchMode !== 'point' && view.vertices) {
    params.set('a', view.vertices.map(position).join(';'))
  }
  return params.toString()
}

/** ``null`` when the text is not a link of this app. Bad values are left out. */
export function decodeView(hash: string): Partial<SharedView> | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const mode = params.get('m')
  if (mode !== 'point' && mode !== 'area' && mode !== 'sight') return null

  const view: Partial<SharedView> = { searchMode: mode }
  for (const [name, key] of Object.entries(KEYS)) {
    const text = params.get(key)
    const value = Number(text)
    if (!text || !Number.isFinite(value)) continue
    const { min, max } = RANGES[name as NumberSetting]
    view[name as NumberSetting] = Math.min(max, Math.max(min, value))
  }
  const flag = (key: string) => (params.has(key) ? params.get(key) === '1' : undefined)
  view.panoramicMode = flag('pan')
  view.skipBuildingsWater = flag('sb')
  view.skipDenseForest = flag('sf')
  const path = Number(params.get('mp'))
  view.maxPathDistanceM = path > 0 && path <= 1000 ? path : null
  view.goal = params.get('goal') === 'far' ? 'far' : 'sky'
  view.dataset = params.get('d') ?? undefined
  // Always set, so that an opened link without a goal keeps its own direction.
  view.skyGoal = SKY_GOAL_KINDS.find((goal) => goal === params.get('sky')) ?? null
  view.skyTurned = view.skyGoal !== null && params.get('turned') === '1'
  view.skyBody = PLANETS.find((body) => body === params.get('body'))
  const date = params.get('date') ?? ''
  if (/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) view.skyDate = date
  const time = params.get('time') ?? ''
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) view.skyTime = time
  view.observer = parsePosition(params.get('p') ?? '') ?? undefined
  const target = parsePosition(params.get('tp') ?? '')
  if (target) {
    const [lng, lat] = target
    const name = params.get('tn')?.slice(0, 100)
    view.sightTarget = { lng, lat, summit: params.get('sm') === '1', ...(name && { name }) }
    const height = Number(params.get('ta'))
    view.sightHeight = Number.isFinite(height)
      ? Math.min(MAX_TARGET_HEIGHT, Math.max(0, height)) : 0
  }
  const corners = (params.get('a') ?? '').split(';').slice(0, MAX_VERTICES).map(parsePosition)
  if (corners.length >= 3 && corners.every((c) => c !== null)) {
    view.vertices = corners as [number, number][]
  }
  // Settings that the link does not name stay as they are.
  return Object.fromEntries(
    Object.entries(view).filter(([, value]) => value !== undefined),
  ) as Partial<SharedView>
}

/** ``geo:`` links usually only work on touch devices; elsewhere a map website. */
export function mapLink([lng, lat]: [number, number], touch: boolean) {
  const [y, x] = [lat.toFixed(5), lng.toFixed(5)]
  return touch
    ? { href: `geo:${y},${x}`, label: 'Open in maps', external: false }
    : {
        href: `https://www.openstreetmap.org/?mlat=${y}&mlon=${x}#map=16/${y}/${x}`,
        label: 'Open in OpenStreetMap',
        external: true,
      }
}

// ---- Favourites of older versions, kept in this browser ----------------------

export interface Favourite {
  name: string
  view: string // as made by ``encodeView``
}

const STORAGE_KEY = 'geohorizon.favourites'
type Store = Pick<Storage, 'getItem'>

export function loadFavourites(store: Store): Favourite[] {
  try {
    const list: unknown = JSON.parse(store.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(list)) return []
    return list.filter((f) => typeof f?.name === 'string' && typeof f?.view === 'string')
  } catch {
    return []
  }
}
