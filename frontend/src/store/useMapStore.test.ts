import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../services/api'
import type { AnalysisResult, JobRecord, JobState } from '../services/api'
import { canCalculate, currentRun, isFaded, isOutdated, useMapStore } from './useMapStore'

vi.mock('../services/api')

const store = () => useMapStore.getState()
/** The job and result of the mode that is shown. */
const run = () => currentRun(store())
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
    expect(run().jobState).toBe('CANCELLED')
    expect(api.fetchResult).not.toHaveBeenCalled()
  })

  it('ignores updates of another job', async () => {
    await submit()
    store().applyJob(record('SUCCESS', { id: 'old' }))
    expect(run().jobState).toBe('QUEUED')
  })

  it('cancels a job that is still being sent', async () => {
    let answer: (value: api.Submitted) => void = () => {}
    vi.mocked(api.startPointView).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const sending = submit()
    await store().cancel()
    answer({ task_id: 'job', warnings: [] })
    await sending
    expect(run().taskId).toBeNull()
    expect(api.cancelJob).toHaveBeenCalledWith('job')
  })

  it('keeps one result per mode', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
    store().setSearchMode('area')
    expect(run().result).toBeNull()
    store().setSearchMode('point')
    expect(run().result).toBe(RESULT)
    expect(isOutdated(store())).toBe(false)
  })

  it('checks a spot of an area result and goes back without calculating', async () => {
    useMapStore.setState({
      dataset: 'dem.tif', searchMode: 'area',
      runs: { ...initial.runs, area: { ...initial.runs.area, result: RESULT, resultKey: 'area request' } },
    })
    await store().checkSpot(12.7, 47.9)
    expect(store().searchMode).toBe('point')
    expect(store().observer).toEqual([12.7, 47.9])
    expect(api.startPointView).toHaveBeenCalledTimes(1)

    store().setSearchMode('area')
    expect(run().result).toBe(RESULT)
    expect(run().resultKey).toBe('area request')
    expect(api.startAreaSearch).not.toHaveBeenCalled()
  })

  it('switches the goal without a request and keeps the result current', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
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

  const drawArea = () =>
    store().openView({
      searchMode: 'area', vertices: [[12.6, 47.8], [12.61, 47.8], [12.61, 47.81]],
    })

  /** A finished point calculation, then settings that differ from it. */
  async function finished() {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
    store().set({ observerHeight: 5 }) // a calculation setting
  }

  it('keeps the job running when the mode changes', async () => {
    await submit()
    store().setSearchMode('area')
    expect(api.cancelJob).not.toHaveBeenCalled()
    expect(run().jobState).toBeNull()
    expect(store().runs.point.jobState).toBe('QUEUED')
  })

  it('gives a result to its own mode while the other one is shown', async () => {
    await submit()
    store().setSearchMode('area')
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(store().runs.point.result).toBe(RESULT))
    expect(run().result).toBeNull()
    store().setSearchMode('point')
    expect(run().result).toBe(RESULT)
  })

  it('cancels only the job of the mode that starts again', async () => {
    vi.mocked(api.startAreaSearch).mockResolvedValue({ task_id: 'area', warnings: [] })
    await submit()
    drawArea()
    await store().calculate()
    expect(api.cancelJob).not.toHaveBeenCalled()

    vi.mocked(api.startPointView).mockResolvedValue({ task_id: 'second', warnings: [] })
    store().setSearchMode('point')
    await store().calculate()
    expect(vi.mocked(api.cancelJob).mock.calls).toEqual([['job']])
    expect(store().runs.area.taskId).toBe('area')
  })

  it('cancels both jobs on reset', async () => {
    vi.mocked(api.startAreaSearch).mockResolvedValue({ task_id: 'area', warnings: [] })
    await submit()
    drawArea()
    await store().calculate()
    store().reset()
    expect(vi.mocked(api.cancelJob).mock.calls).toEqual([['job'], ['area']])
  })

  it('ignores the answer to a replaced submission', async () => {
    let answer: (value: api.Submitted) => void = () => {}
    vi.mocked(api.startPointView).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const first = submit()
    vi.mocked(api.startPointView).mockResolvedValue({ task_id: 'second', warnings: [] })
    await submit()
    answer({ task_id: 'first', warnings: [] })
    await first
    expect(run().taskId).toBe('second')
    expect(api.cancelJob).toHaveBeenCalledWith('first')
  })

  it('shows the old result, faded, until the new one arrives', async () => {
    await finished()
    vi.mocked(api.startPointView).mockResolvedValue({ task_id: 'second', warnings: [] })
    await store().calculate()
    expect(run().result).toBe(RESULT)
    expect(isFaded(store())).toBe(true)

    const next = { ...RESULT }
    vi.mocked(api.fetchResult).mockResolvedValue(next)
    store().applyJob(record('SUCCESS', { id: 'second' }))
    await vi.waitFor(() => expect(run().result).toBe(next))
    expect(isFaded(store())).toBe(false)
  })

  it.each(['FAILURE', 'CANCELLED'] as const)('keeps the old result after %s', async (state) => {
    await finished()
    await store().calculate()
    if (state === 'CANCELLED') await store().cancel()
    else store().applyJob(record(state, { error: 'No' }))
    expect(run().result).toBe(RESULT)
    expect(run().jobState).toBe(state)
    expect(isOutdated(store())).toBe(true)
  })

  it('shows the error of the job', async () => {
    await submit()
    store().applyJob(record('FAILURE', { error: 'Outside the data' }))
    expect(run().errorMessage).toBe('Outside the data')
  })

  it('shows why a request was refused', async () => {
    vi.mocked(api.startPointView).mockRejectedValue(new Error('The position is outside.'))
    await submit()
    expect(run().jobState).toBe('FAILURE')
    expect(run().errorMessage).toBe('The position is outside.')
  })

  it('can load a result again after a failure', async () => {
    vi.mocked(api.fetchResult).mockRejectedValueOnce(new Error('network'))
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().resultError).toBe('network'))
    await store().loadResult()
    expect(run().resultError).toBeNull()
    expect(run().result).toBe(RESULT)
  })

  it('marks the result as outdated when a setting changes', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
    expect(isOutdated(store())).toBe(false)
    store().set({ observerHeight: 5 })
    expect(isOutdated(store())).toBe(true)
    store().set({ observerHeight: 1.8, terrainExaggeration: 2 })
    expect(isOutdated(store())).toBe(false)
  })

  it('turns the cone without a request or an outdated result', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
    store().set({ azimuth: 90, fov: 90, targetAltitudeDeg: 5, panoramicMode: true })
    expect(isOutdated(store())).toBe(false)
    expect(isFaded(store())).toBe(false)
    expect(api.startPointView).toHaveBeenCalledTimes(1)
  })

  it('keeps a pinned direction of the chart until it is released', () => {
    store().setChartAzimuth(10)
    store().pinChart(20)
    store().setChartAzimuth(30)
    expect(store().chartAzimuth).toBe(20)
    store().pinChart(40) // another one
    expect([store().chartAzimuth, store().chartPinned]).toEqual([40, true])
    store().pinChart(40) // the same one again
    expect(store().chartPinned).toBe(false)
    store().pinChart(50)
    store().releaseChart()
    expect([store().chartAzimuth, store().chartPinned]).toEqual([null, false])
  })

  it('sends a full circle for the panoramic view', async () => {
    store().set({ panoramicMode: true })
    await submit()
    expect(api.startPointView).toHaveBeenCalledWith(
      expect.objectContaining({ fov: 360, horizon_km: 100 }),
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

describe('reset', () => {
  beforeEach(() => {
    useMapStore.setState(initial, true)
    vi.resetAllMocks()
    vi.mocked(api.startPointView).mockResolvedValue({ task_id: 'job', warnings: [] })
    vi.mocked(api.fetchResult).mockResolvedValue(RESULT)
    vi.mocked(api.cancelJob).mockResolvedValue(record('CANCELLED'))
  })

  it('can be undone', async () => {
    await submit()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(RESULT))
    store().reset()
    expect(store().observer).toBeNull()
    expect(run().result).toBeNull()
    store().undoReset()
    expect(store().observer).toEqual([12.65, 47.85])
    expect(run().result).toBe(RESULT)
    expect(store().undo).toBeNull()
  })

  it('shows a job that it stopped as cancelled after an undo', async () => {
    await submit()
    store().reset()
    store().undoReset()
    expect(run().jobState).toBe('CANCELLED')
  })

  it('forgets the copy when a new position is placed', async () => {
    await submit()
    store().reset()
    store().placeObserver(12.7, 47.9)
    expect(store().undo).toBeNull()
  })
})

describe('live view of an area search', () => {
  const AREA_RESULT = {
    type: 'FeatureCollection',
    features: [],
    meta: { warnings: [], settings: {}, grid: {}, layers: { rays: 180, types: {} } },
  } as unknown as AnalysisResult

  beforeEach(() => {
    store().reset()
    useMapStore.setState(initial, true)
    vi.resetAllMocks()
    vi.mocked(api.startAreaSearch).mockResolvedValue({ task_id: 'job', warnings: [] })
    vi.mocked(api.fetchResult).mockResolvedValue(AREA_RESULT)
    vi.mocked(api.fetchLayer).mockResolvedValue(new ArrayBuffer(0))
    vi.mocked(api.cancelJob).mockResolvedValue(record('CANCELLED'))
  })

  async function searched() {
    useMapStore.setState({ dataset: 'dem.tif', searchMode: 'area' })
    store().setArea([[12.6, 47.8], [12.61, 47.8], [12.61, 47.81]])
    await store().calculate()
    store().applyJob(record('SUCCESS'))
    await vi.waitFor(() => expect(run().result).toBe(AREA_RESULT))
  }

  it('loads the angles with the result, the other layers only when asked', async () => {
    await searched()
    await vi.waitFor(() => expect(run().layers.angle).toBeDefined())
    expect(vi.mocked(api.fetchLayer).mock.calls).toEqual([['job', 'angle']])
    await store().loadLayers()
    await store().loadLayers()
    expect(api.fetchLayer).toHaveBeenCalledTimes(6)
  })

  it('turns the cone without a request and stays current', async () => {
    await searched()
    store().set({ azimuth: 90, fov: 60, targetAltitudeDeg: 5, panoramicMode: true })
    expect(isOutdated(store())).toBe(false)
    expect(api.startAreaSearch).toHaveBeenCalledTimes(1)
    store().set({ treeHeight: 10 })
    expect(isOutdated(store())).toBe(true)
  })

  it('updates the ranked view when the cone rests', async () => {
    vi.useFakeTimers()
    store().set({ azimuth: 90 })
    store().set({ azimuth: 100 })
    expect(store().settled.azimuth).toBe(270)
    vi.advanceTimersByTime(250)
    expect(store().settled).toEqual({ azimuth: 100, fov: 40, target: 2 })
    vi.useRealTimers()
  })

  it('edits the corners of the area and undoes a drawn one', async () => {
    for (const vertex of [[12.6, 47.8], [12.7, 47.8], [12.7, 47.9]] as const) {
      store().addDraftVertex([...vertex])
    }
    store().undoDraftVertex()
    expect(store().draftVertices).toHaveLength(2)

    store().setArea([[12.6, 47.8], [12.7, 47.8], [12.7, 47.9], [12.6, 47.9]])
    expect(store().draftVertices).toEqual([])
    store().removeVertex(1)
    expect(store().searchPolygon?.geometry.coordinates[0]).toHaveLength(4)
    store().removeVertex(1) // at least three stay
    expect(store().searchPolygon?.geometry.coordinates[0]).toHaveLength(4)
  })

  it('refuses an area whose outline crosses itself', () => {
    useMapStore.setState({ dataset: 'dem.tif', searchMode: 'area' })
    store().setArea([[12.6, 47.8], [12.61, 47.81], [12.61, 47.8], [12.6, 47.81]])
    expect(canCalculate(store())).toBe(false)
  })

  it('forgets the selected position with a new result', async () => {
    await searched()
    store().select(0)
    vi.mocked(api.fetchResult).mockResolvedValue({ ...AREA_RESULT })
    await store().loadResult('area')
    expect(store().selected).toBeNull()
  })
})
