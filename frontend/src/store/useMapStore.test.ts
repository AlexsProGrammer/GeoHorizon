import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../services/api'
import type { AnalysisResult, JobRecord, JobState } from '../services/api'
import { canCalculate, isOutdated, useMapStore } from './useMapStore'

vi.mock('../services/api')

const store = () => useMapStore.getState()
const initial = useMapStore.getState()

const record = (state: JobState, extra: Partial<JobRecord> = {}): JobRecord => ({
  id: 'job',
  kind: 'point',
  state,
  progress: 40,
  step: state,
  error: null,
  created_at: 0,
  updated_at: 0,
  ...extra,
})

const RESULT = { type: 'PointView', meta: { warnings: [] } } as unknown as AnalysisResult

async function submit() {
  useMapStore.setState({ dataset: 'dem.tif', observer: [12.65, 47.85] })
  await store().calculate()
}

describe('jobs', () => {
  beforeEach(() => {
    store().reset()
    useMapStore.setState(initial, true)
    vi.resetAllMocks()
    vi.mocked(api.startPointView).mockResolvedValue({ task_id: 'job', warnings: [] })
    vi.mocked(api.fetchResult).mockResolvedValue(RESULT)
    vi.mocked(api.cancelJob).mockResolvedValue(record('CANCELLED'))
  })

  it('ignores updates after a cancel', async () => {
    await submit()
    await store().cancel()
    store().applyJob(record('RUNNING'))
    store().applyJob(record('SUCCESS'))
    expect(store().jobState).toBe('CANCELLED')
    expect(api.fetchResult).not.toHaveBeenCalled()
  })

  it('ignores updates of another job', async () => {
    await submit()
    store().applyJob(record('SUCCESS', { id: 'old' }))
    expect(store().jobState).toBe('QUEUED')
  })

  it('cancels a job that is still being sent', async () => {
    let answer: (value: api.Submitted) => void = () => {}
    vi.mocked(api.startPointView).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const sending = submit()
    await store().cancel()
    answer({ task_id: 'job', warnings: [] })
    await sending
    expect(store().taskId).toBeNull()
    expect(api.cancelJob).toHaveBeenCalledWith('job')
  })

  it('keeps one result per mode', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(store().result).toBe(RESULT))
    store().setSearchMode('area')
    expect(store().result).toBeNull()
    store().setSearchMode('point')
    expect(store().result).toBe(RESULT)
    expect(isOutdated(store())).toBe(false)
  })

  it('checks a spot of an area result and goes back without calculating', async () => {
    useMapStore.setState({
      dataset: 'dem.tif', searchMode: 'area', result: RESULT, resultKey: 'area request',
    })
    await store().checkSpot(12.7, 47.9)
    expect(store().searchMode).toBe('point')
    expect(store().observer).toEqual([12.7, 47.9])
    expect(api.startPointView).toHaveBeenCalledTimes(1)

    store().setSearchMode('area')
    expect(store().result).toBe(RESULT)
    expect(store().resultKey).toBe('area request')
    expect(api.startAreaSearch).not.toHaveBeenCalled()
  })

  it('switches the goal without a request and keeps the result current', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(store().result).toBe(RESULT))
    vi.mocked(api.startPointView).mockClear()
    store().set({ goal: 'far', minScore: 0.5 })
    expect(isOutdated(store())).toBe(false)
    expect(api.startPointView).not.toHaveBeenCalled()
  })

  it('opens a shared view', () => {
    store().openView({
      searchMode: 'area', azimuth: 90,
      vertices: [[12.6, 47.8], [12.7, 47.8], [12.7, 47.9]],
    })
    expect(store().azimuth).toBe(90)
    expect(store().searchPolygon?.geometry.coordinates[0]).toHaveLength(4)
    expect(store().estimatedPointCount).toBeGreaterThan(0)
  })

  it('cancels the running job when the mode changes', async () => {
    await submit()
    store().setSearchMode('area')
    expect(api.cancelJob).toHaveBeenCalledWith('job')
    expect(store().jobState).toBeNull()
  })

  it('shows the error of the job', async () => {
    await submit()
    store().applyJob(record('FAILURE', { error: 'Outside the data' }))
    expect(store().errorMessage).toBe('Outside the data')
  })

  it('shows why a request was refused', async () => {
    vi.mocked(api.startPointView).mockRejectedValue(new Error('The position is outside.'))
    await submit()
    expect(store().jobState).toBe('FAILURE')
    expect(store().errorMessage).toBe('The position is outside.')
  })

  it('can load a result again after a failure', async () => {
    vi.mocked(api.fetchResult).mockRejectedValueOnce(new Error('network'))
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(store().resultError).toBe('network'))
    await store().loadResult()
    expect(store().resultError).toBeNull()
    expect(store().result).toBe(RESULT)
  })

  it('marks the result as outdated when a setting changes', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(store().result).toBe(RESULT))
    expect(isOutdated(store())).toBe(false)
    store().set({ targetAltitudeDeg: 5 })
    expect(isOutdated(store())).toBe(true)
    store().set({ targetAltitudeDeg: 2, terrainExaggeration: 2 })
    expect(isOutdated(store())).toBe(false)
  })

  it('sends a full circle for the panoramic view', async () => {
    store().set({ panoramicMode: true })
    await submit()
    expect(api.startPointView).toHaveBeenCalledWith(
      expect.objectContaining({ fov: 360, display_spacing_m: 50, horizon_km: 100 }),
    )
  })
})

describe('positions and areas', () => {
  beforeEach(() => useMapStore.setState(initial, true))

  const dataset = {
    filename: 'dem.tif',
    coverage: {
      type: 'Polygon',
      coordinates: [[[12, 47], [13, 47], [13, 48], [12, 48], [12, 47]]],
    },
  } as unknown as api.DatasetInfo

  it('refuses a position outside the elevation data', () => {
    useMapStore.setState({ datasets: [dataset], dataset: 'dem.tif' })
    expect(store().placeObserver(14, 47.5)).toBe(false)
    expect(store().observer).toBeNull()
    expect(store().notice).toBeTruthy()
    expect(store().placeObserver(12.5, 47.5)).toBe(true)
  })

  it('blocks an area above the server limit', () => {
    useMapStore.setState({ dataset: 'dem.tif', searchMode: 'area' })
    for (const vertex of [[12.5, 47.5], [12.6, 47.5], [12.6, 47.6], [12.5, 47.6]]) {
      store().addDraftVertex(vertex as [number, number])
    }
    store().finishArea()
    expect(canCalculate(store())).toBe(true)
    store().set({ gridStepM: 10 })
    expect(canCalculate(store())).toBe(false)
  })
})
