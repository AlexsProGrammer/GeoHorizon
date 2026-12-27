import { create } from 'zustand'
import type { Feature, Polygon } from 'geojson'
import {
  cancelJob,
  fetchDatasets,
  fetchResult,
  startAreaSearch,
  startPointView,
  type AnalysisResult,
  type AreaSearchRequest,
  type DatasetInfo,
  type JobRecord,
  type JobState,
  type PointRequest,
  type ServerLimits,
  type Warning,
} from '../services/api'
import { estimateGridPointCount, pointInCoverage } from '../services/geometry'
import { FINAL_STATES } from '../services/jobTracker'
import { areaLimitError, buildRequest, type Settings } from '../services/request'
import type { Goal, QualityKey, QualityVisibility, SpotFilters } from '../services/quality'
import type { SharedView } from '../services/share'

export type SearchMode = 'point' | 'area'

export interface HoverInfo {
  x: number
  y: number
  lng: number
  lat: number
  elevation: number | null
  features: string[] // base map
  detail: string[] // result dot or arc
}

interface JobSlice {
  taskId: string | null
  jobState: JobState | null
  progress: number
  step: string
  errorMessage: string | null
  connectionLost: boolean
  resultError: string | null
  warnings: Warning[] // of the running job
}

const NO_JOB: JobSlice = {
  taskId: null,
  jobState: null,
  progress: 0,
  step: '',
  errorMessage: null,
  connectionLost: false,
  resultError: null,
  warnings: [],
}

interface ModeResult {
  result: AnalysisResult | null
  resultKey: string | null
}

/** Settings that only change what is shown, never the request. */
type ViewSettings = SpotFilters & { goal: Goal; terrainExaggeration: number }

export interface MapState extends Settings, JobSlice, ViewSettings {
  observer: [number, number] | null // lng, lat
  searchMode: SearchMode
  searchPolygon: Feature<Polygon> | null
  draftVertices: [number, number][]
  estimatedPointCount: number

  datasets: DatasetInfo[]
  datasetsLoaded: boolean // true once the server has answered
  dataset: string | null
  limits: ServerLimits

  result: AnalysisResult | null
  resultKey: string | null // the request that produced the result
  legendVisibility: QualityVisibility
  /** The results of the other mode, kept while it is not shown. */
  stash: Partial<Record<SearchMode, ModeResult>>

  highlight: number | null // feature index of the hovered spot
  focus: { center: [number, number] } | null // where the map should fly to
  chartAzimuth: number | null // direction hovered in the horizon chart

  notice: string | null
  hover: HoverInfo | null

  set: (settings: Partial<Settings & ViewSettings>) => void
  setSearchMode: (mode: SearchMode) => void
  setDataset: (filename: string) => void
  /** Returns false, with a notice, for a position without elevation data. */
  placeObserver: (lng: number, lat: number) => boolean
  addDraftVertex: (vertex: [number, number]) => void
  finishArea: () => void
  clearArea: () => void
  /** Calculate a spot of the area result as a single point. */
  checkSpot: (lng: number, lat: number) => Promise<void>
  openView: (view: Partial<SharedView>) => void
  setHighlight: (index: number | null) => void
  focusOn: (center: [number, number]) => void
  setChartAzimuth: (azimuth: number | null) => void
  toggleQuality: (key: QualityKey) => void
  showNotice: (message: string | null) => void
  setHover: (hover: HoverInfo | null) => void

  calculate: () => Promise<void>
  cancel: () => Promise<void>
  applyJob: (record: JobRecord) => void
  loseJob: (message: string) => void
  setConnected: (connected: boolean) => void
  loadResult: () => Promise<void>
  dismissJob: () => void
  reset: () => void
  loadDatasets: () => Promise<void>
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const requestOf = (state: MapState) => buildRequest(state)

/** The result was calculated with other settings than the ones shown. */
export const isOutdated = (state: MapState) =>
  state.result !== null && JSON.stringify(requestOf(state)) !== state.resultKey

export const canCalculate = (state: MapState) =>
  requestOf(state) !== null &&
  state.jobState !== 'QUEUED' &&
  state.jobState !== 'RUNNING' &&
  (state.searchMode === 'point' ||
    areaLimitError(state.searchPolygon, state.gridStepM, state.limits) === null)

// Counts submissions, so that the answer to an abandoned one is dropped.
let submission = 0
// The key of the job that is running; becomes ``resultKey`` with its result.
let pendingKey: string | null = null

export const useMapStore = create<MapState>((set, get) => {
  /** Forget the job, and stop it on the server if it still runs. */
  function abandonJob() {
    submission++
    const { taskId, jobState } = get()
    if (taskId && jobState && !FINAL_STATES.has(jobState)) void cancelJob(taskId).catch(() => {})
    set(NO_JOB)
  }

  return {
    ...NO_JOB,
    observer: null,
    radiusKm: 10,
    azimuth: 270,
    fov: 40,
    panoramicMode: false,
    targetAltitudeDeg: 2,
    horizonKm: 100,
    observerHeight: 1.8,
    treeHeight: 30,
    buildingHeight: 15,
    displaySpacingM: 50,
    gridStepM: 50,
    skipBuildingsWater: true,
    skipDenseForest: false,
    maxPathDistanceM: null,
    goal: 'sky',
    minScore: null,
    maxBlockedDeg: null,

    searchMode: 'point',
    searchPolygon: null,
    draftVertices: [],
    estimatedPointCount: 0,

    datasets: [],
    datasetsLoaded: false,
    dataset: null,
    limits: { max_area_points: 50_000, max_area_side_m: 40_000 },

    result: null,
    resultKey: null,
    legendVisibility: { green: true, yellow: true, red: true, grey: true },
    terrainExaggeration: 1,
    stash: {},
    highlight: null,
    focus: null,
    chartAzimuth: null,

    notice: null,
    hover: null,

    set: (settings) =>
      set((state) => ({
        ...settings,
        estimatedPointCount: estimateGridPointCount(
          state.searchPolygon,
          settings.gridStepM ?? state.gridStepM,
        ),
      })),

    setSearchMode: (searchMode) => {
      const { searchMode: previous, result, resultKey, stash } = get()
      if (searchMode === previous) return
      abandonJob()
      set({
        searchMode,
        stash: { ...stash, [previous]: { result, resultKey } },
        result: stash[searchMode]?.result ?? null,
        resultKey: stash[searchMode]?.resultKey ?? null,
        draftVertices: [],
        notice: null,
        highlight: null,
        chartAzimuth: null,
      })
    },

    checkSpot: async (lng, lat) => {
      get().setSearchMode('point')
      set({ observer: [lng, lat], focus: { center: [lng, lat] } })
      await get().calculate()
    },

    openView: ({ searchMode, vertices, dataset, observer, ...settings }) => {
      if (searchMode) get().setSearchMode(searchMode)
      get().set(settings)
      if (dataset) set({ dataset })
      if (observer) set({ observer, focus: { center: observer } })
      if (vertices) {
        set({ searchPolygon: null, draftVertices: vertices })
        get().finishArea()
      }
    },

    setHighlight: (highlight) => set({ highlight }),
    focusOn: (center) => set({ focus: { center } }),
    setChartAzimuth: (chartAzimuth) => set({ chartAzimuth }),

    setDataset: (dataset) => set({ dataset }),

    placeObserver: (lng, lat) => {
      const { datasets, dataset } = get()
      const selected = datasets.find((d) => d.filename === dataset)
      if (selected && !pointInCoverage(lng, lat, selected.coverage)) {
        set({ notice: 'No elevation data here. Click inside the dashed outline.' })
        return false
      }
      set({ observer: [lng, lat], notice: null })
      return true
    },

    addDraftVertex: (vertex) => {
      const { datasets, dataset, draftVertices, searchPolygon } = get()
      if (searchPolygon) return
      if (draftVertices.some((v) => v[0] === vertex[0] && v[1] === vertex[1])) return
      const selected = datasets.find((d) => d.filename === dataset)
      const outside = selected && !pointInCoverage(vertex[0], vertex[1], selected.coverage)
      set({
        draftVertices: [...draftVertices, vertex],
        notice: outside ? 'This corner has no elevation data (outside the dashed outline).' : null,
      })
    },

    finishArea: () => {
      const { draftVertices, gridStepM } = get()
      if (draftVertices.length < 3) return
      const searchPolygon: Feature<Polygon> = {
        type: 'Feature',
        properties: {},
        geometry: { type: 'Polygon', coordinates: [[...draftVertices, draftVertices[0]]] },
      }
      set({
        searchPolygon,
        draftVertices: [],
        estimatedPointCount: estimateGridPointCount(searchPolygon, gridStepM),
      })
    },

    clearArea: () =>
      set({ searchPolygon: null, draftVertices: [], estimatedPointCount: 0, notice: null }),

    toggleQuality: (key) =>
      set((state) => ({
        legendVisibility: { ...state.legendVisibility, [key]: !state.legendVisibility[key] },
      })),

    showNotice: (notice) => set({ notice }),
    setHover: (hover) => set({ hover }),

    calculate: async () => {
      const state = get()
      const request = requestOf(state)
      if (!request || !canCalculate(state)) return
      const current = ++submission
      pendingKey = JSON.stringify(request)
      set({
        ...NO_JOB, jobState: 'QUEUED', step: 'Sending…', result: null, resultKey: null,
        highlight: null, chartAzimuth: null,
      })
      try {
        const submitted =
          state.searchMode === 'area'
            ? await startAreaSearch(request as AreaSearchRequest)
            : await startPointView(request as PointRequest)
        if (current !== submission) {
          await cancelJob(submitted.task_id).catch(() => {})
          return
        }
        set({ taskId: submitted.task_id, warnings: submitted.warnings, step: 'Queued' })
      } catch (error) {
        if (current !== submission) return
        set({ jobState: 'FAILURE', errorMessage: message(error) })
      }
    },

    cancel: async () => {
      const { taskId } = get()
      if (!taskId) {
        submission++ // still being sent: cancelled once the id arrives
        set({ jobState: 'CANCELLED', step: 'Cancelled' })
        return
      }
      try {
        get().applyJob(await cancelJob(taskId))
      } catch (error) {
        set({ errorMessage: `Could not cancel: ${message(error)}` })
      }
    },

    applyJob: (record) => {
      const { taskId, jobState } = get()
      if (record.id !== taskId || (jobState && FINAL_STATES.has(jobState))) return
      set({
        jobState: record.state,
        progress: record.progress,
        step: record.step,
        errorMessage: record.error,
      })
      if (record.state === 'SUCCESS') void get().loadResult()
    },

    loseJob: (errorMessage) => set({ jobState: 'FAILURE', errorMessage }),
    setConnected: (connected) => set({ connectionLost: !connected }),

    loadResult: async () => {
      const { taskId } = get()
      if (!taskId) return
      const current = submission
      set({ resultError: null })
      try {
        const result = await fetchResult(taskId)
        if (current !== submission) return
        set({ result, resultKey: pendingKey })
      } catch (error) {
        if (current !== submission) return
        set({ resultError: message(error) })
      }
    },

    // Hides the finished job; its result stays on the map.
    dismissJob: () => set(NO_JOB),

    reset: () => {
      abandonJob()
      set({
        observer: null,
        searchPolygon: null,
        draftVertices: [],
        estimatedPointCount: 0,
        result: null,
        resultKey: null,
        stash: {},
        highlight: null,
        chartAzimuth: null,
        notice: null,
      })
    },

    loadDatasets: async () => {
      try {
        const { datasets, limits } = await fetchDatasets()
        set((state) => ({
          datasets,
          datasetsLoaded: true,
          limits: limits ?? state.limits,
          dataset: datasets.some((d) => d.filename === state.dataset)
            ? state.dataset
            : (datasets[0]?.filename ?? null),
        }))
      } catch (error) {
        set({ datasets: [], dataset: null, notice: `Could not load the datasets: ${message(error)}` })
      }
    },
  }
})
