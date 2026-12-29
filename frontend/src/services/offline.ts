/**
 * The last results, kept in the browser: without a connection to the server they
 * can still be read. New calculations need it.
 */

import { decodeGround } from './ground'
import { fetchLayer } from './api'
import { useMapStore, MODES, type MapState, type Run } from '../store/useMapStore'

const DATABASE = 'geohorizon'
const STORE = 'last'
const KEY = 'results'
const SAVE_DELAY_MS = 1000

/** What is needed to show the results again. */
interface Saved {
  state: Pick<MapState,
    'datasets' | 'dataset' | 'observer' | 'searchPolygon' | 'searchMode' | 'sightTarget' |
    'sightHeight' | 'azimuth' | 'fov' | 'panoramicMode' | 'targetAltitudeDeg' | 'radiusKm' |
    'horizonKm' | 'observerHeight' | 'treeHeight' | 'buildingHeight' | 'gridStepM' |
    'skipBuildingsWater' | 'skipDenseForest' | 'maxPathDistanceM'>
  runs: Partial<Record<(typeof MODES)[number],
    Pick<Run, 'result' | 'resultKey' | 'resultId' | 'layers'>>>
  ground: { id: string; png: ArrayBuffer } | null
}

async function withStore<T>(
  mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1)
    open.onupgradeneeded = () => open.result.createObjectStore(STORE)
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode)
      const request = run(transaction.objectStore(STORE))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

/** The ground image of the point result, fetched once. */
async function groundOf(id: string | null, known: Saved['ground']): Promise<Saved['ground']> {
  if (!id) return null
  if (known?.id === id) return known
  try {
    return { id, png: await fetchLayer(id, 'ground') }
  } catch {
    return null
  }
}

let ground: Saved['ground'] = null

async function save(state: MapState) {
  const runs: Saved['runs'] = {}
  for (const mode of MODES) {
    const { result, resultKey, resultId, layers } = state.runs[mode]
    if (result) runs[mode] = { result, resultKey, resultId, layers }
  }
  // Never replace what was kept with nothing.
  if (!Object.keys(runs).length) return
  ground = await groundOf(runs.point?.resultId ?? null, ground)
  const {
    datasets, dataset, observer, searchPolygon, searchMode, sightTarget, sightHeight, azimuth,
    fov, panoramicMode, targetAltitudeDeg, radiusKm, horizonKm, observerHeight, treeHeight,
    buildingHeight, gridStepM, skipBuildingsWater, skipDenseForest, maxPathDistanceM,
  } = state
  const saved: Saved = {
    state: {
      datasets, dataset, observer, searchPolygon, searchMode, sightTarget, sightHeight, azimuth,
      fov, panoramicMode, targetAltitudeDeg, radiusKm, horizonKm, observerHeight, treeHeight,
      buildingHeight, gridStepM, skipBuildingsWater, skipDenseForest, maxPathDistanceM,
    },
    runs,
    ground,
  }
  await withStore('readwrite', (store) => store.put(saved, KEY))
}

/** Keep every new result, and the layers of it as they arrive. */
export function keepResults(): () => void {
  if (!('indexedDB' in window)) return () => {}
  let timer: ReturnType<typeof setTimeout> | undefined
  const changed = (a: Run, b: Run) => a.result !== b.result || a.layers !== b.layers
  const stop = useMapStore.subscribe((state, before) => {
    if (!MODES.some((mode) => changed(state.runs[mode], before.runs[mode]))) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      // Full or blocked storage only means there is nothing to read offline.
      void save(useMapStore.getState()).catch(() => {})
    }, SAVE_DELAY_MS)
  })
  return () => {
    clearTimeout(timer)
    stop()
  }
}

/** Show the kept results again. Returns whether there were any. */
export async function restoreResults(): Promise<boolean> {
  if (!('indexedDB' in window)) return false
  const saved = await withStore<Saved | undefined>('readonly', (store) => store.get(KEY))
    .catch(() => undefined)
  if (!saved) return false
  ground = saved.ground
  const runs = { ...useMapStore.getState().runs }
  for (const mode of MODES) {
    const kept = saved.runs[mode]
    if (kept) runs[mode] = { ...runs[mode], ...kept }
  }
  useMapStore.setState({ ...saved.state, runs, datasetsLoaded: true })
  const kept = saved.ground
  const point = saved.runs.point?.result
  if (kept && point?.type === 'PointView') {
    await decodeGround(kept.png, point.meta.ground)
      .catch(() => null)
      .then((image) => image && useMapStore.setState({ ground: { id: kept.id, image } }))
  }
  return true
}
