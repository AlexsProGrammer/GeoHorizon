import { create } from 'zustand'
import type { Feature, Polygon } from 'geojson'
import {
  cancelJob,
  fetchDatasets,
  fetchLayer,
  fetchResult,
  startAreaSearch,
  startPointView,
  startSightSearch,
  type AnalysisResult,
  type AreaSearchRequest,
  type DatasetInfo,
  type JobRecord,
  type JobState,
  type PointRequest,
  type PointView,
  type ServerLimits,
  type SightRequest,
  type Warning,
} from '../services/api'
import { isoDay, type Planet, type SkyGoal } from '../services/aim'
import { DEFAULT_SETTINGS } from '../services/defaults'
import { loadNight, saveNight, type NightMode } from '../services/night'
import { SKY_GOALS } from '../services/presets'
import { estimateGridPointCount, pointInCoverage } from '../services/geometry'
import { FINAL_STATES, isRunning } from '../services/jobTracker'
import {
  areaLimitError,
  buildRequest,
  calculationKey,
  SCORING_END,
  SCORING_START,
  type SearchMode,
  type Settings,
  type SharedTarget,
} from '../services/request'
import type { Goal, QualityKey, QualityVisibility, SpotFilters } from '../services/quality'
import type { SharedView } from '../services/share'
import type { Ground } from '../services/ground'
import type { FarMeasure, PaletteName } from '../services/heatmap'
import { LAYER_NAMES, LAYER_TYPES, RAYS, type LayerName, type Layers, type View } from '../services/skyline'

export type { SearchMode }
export const MODES: SearchMode[] = ['point', 'area', 'sight']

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
  workerMissing: boolean // queued, and no worker to start it
  scoringSince: { progress: number; at: number } | null // for the remaining time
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
  workerMissing: false,
  scoringSince: null,
}

/** The calculation and result of one mode. */
export interface Run extends JobSlice {
  result: AnalysisResult | null
  resultKey: string | null // the request that produced the result
  pendingKey: string | null // the request that is being calculated
  submission: number // counts starts, so that the answer to a replaced one is dropped
  resultId: string | null // the job of the result, for its layers
  layers: Layers // of an area result
  layerError: string | null
}

const NEW_RUN: Run = {
  ...NO_JOB,
  result: null,
  resultKey: null,
  pendingKey: null,
  submission: 0,
  resultId: null,
  layers: {},
  layerError: null,
}

/** Settings that only change what is shown, never the request. */
type DisplaySettings = SpotFilters & {
  goal: Goal
  terrainExaggeration: number
  hillShading: boolean
  palette: PaletteName
  compare: boolean // colours from the worst to the best position of the result
  heatOpacity: number
  showPositions: boolean // the dots, in addition to the heatmap
  farMeasure: FarMeasure
  skyGoal: SkyGoal | null
  skyBody: Planet
  skyDate: string // 'YYYY-MM-DD'
  skyTime: string // 'HH:MM'
  skyTurned: boolean // the cone was turned by hand, so it no longer follows the date
}

/** A change of one of these shows another moment. */
const SKY_KEYS = ['skyGoal', 'skyBody', 'skyDate', 'skyTime'] as const

/** What ``reset`` removed, to bring it back. */
type ResetCopy = Pick<
  MapState,
  'observer' | 'searchPolygon' | 'draftVertices' | 'estimatedPointCount' | 'runs' | 'sightTarget'
>

export interface MapState extends Settings, DisplaySettings {
  observer: [number, number] | null // lng, lat
  searchMode: SearchMode
  searchPolygon: Feature<Polygon> | null
  draftVertices: [number, number][]
  estimatedPointCount: number
  sightTarget: SharedTarget | null
  sightHeight: number // of the target above its ground
  sightSelected: number | null // index of the position of a sight result
  cameFrom: 'area' | 'sight' | null // the result a checked spot was picked from

  datasets: DatasetInfo[]
  datasetsLoaded: boolean // true once the server has answered
  dataset: string | null
  limits: ServerLimits

  runs: Record<SearchMode, Run> // all can calculate at the same time
  legendVisibility: QualityVisibility

  highlight: number | null // feature index of the hovered spot
  focus: { center: [number, number] } | null // where the map should fly to
  chartAzimuth: number | null // direction hovered or pinned in the horizon chart
  chartPinned: boolean // then hovering does not change it
  /** The visible ground of the point result of job ``id``. */
  ground: { id: string; image: Ground } | null
  groundError: string | null
  selected: number | null // feature index of the position whose card is open
  editingArea: boolean // the corners of an area with a result can be dragged
  /** The cone once it rests: the ranked list follows this one. */
  settled: View

  undo: ResetCopy | null // after a reset
  seenNotes: string[] // warning codes whose note has opened once

  notice: string | null
  hover: HoverInfo | null

  skyAt: number | null // the moment picked with the slider, in ms
  night: NightMode

  set: (settings: Partial<Settings & DisplaySettings>) => void
  setSearchMode: (mode: SearchMode) => void
  /** ``null`` keeps the cone and forgets the goal. */
  chooseSkyGoal: (goal: SkyGoal | null) => void
  /** Follow the date again after the cone was turned. */
  followSky: () => void
  setSkyAt: (time: number | null) => void
  setNight: (mode: NightMode) => void
  setDataset: (filename: string) => void
  /** Returns false, with a notice, for a position without elevation data. */
  placeObserver: (lng: number, lat: number) => boolean
  addDraftVertex: (vertex: [number, number]) => void
  finishArea: () => void
  clearArea: () => void
  /** Replace the search area, keeping the results. */
  setArea: (vertices: [number, number][]) => void
  removeVertex: (index: number) => void
  undoDraftVertex: () => void
  setEditingArea: (editing: boolean) => void
  select: (index: number | null) => void
  /** The layers of the area result that are not there yet. */
  loadLayers: (names?: LayerName[]) => Promise<void>
  /** Calculate a spot of a result as a single point, turned to ''azimuth''. */
  checkSpot: (lng: number, lat: number, azimuth?: number) => Promise<void>
  setSightTarget: (target: SharedTarget | null) => void
  setSightHeight: (metres: number) => void
  selectSight: (index: number | null) => void
  /** From where can the position of this result be seen? */
  lookBack: (result: PointView) => void
  openView: (view: Partial<SharedView>) => void
  setHighlight: (index: number | null) => void
  focusOn: (center: [number, number]) => void
  setChartAzimuth: (azimuth: number | null) => void
  /** Keep a direction; the same one again lets it go. */
  pinChart: (azimuth: number) => void
  releaseChart: () => void
  toggleQuality: (key: QualityKey) => void
  showNotice: (message: string | null) => void
  setHover: (hover: HoverInfo | null) => void

  calculate: () => Promise<void> // replaces a running job of this mode
  cancel: () => Promise<void>
  applyJob: (record: JobRecord) => void
  loseJob: (taskId: string, message: string) => void
  setConnected: (taskId: string, connected: boolean) => void
  loadResult: (mode?: SearchMode) => Promise<void>
  dismissJob: () => void
  reset: () => void
  undoReset: () => void
  forgetUndo: () => void
  seeNotes: (codes: string[]) => void
  loadDatasets: () => Promise<void>
  refreshLimits: () => Promise<void>
}

const NO_CHART_DIRECTION = { chartAzimuth: null, chartPinned: false }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const requestOf = (state: MapState) => buildRequest(state)

export const viewOfCone = (state: Settings): View => ({
  azimuth: state.azimuth,
  fov: state.panoramicMode ? 360 : state.fov,
  target: state.targetAltitudeDeg,
})

export const currentRun = (state: MapState) => state.runs[state.searchMode]

/** Of the running calculation, otherwise of the result that is shown. */
export const activeWarnings = (state: MapState) => {
  const { result, jobState, warnings } = currentRun(state)
  return isRunning(jobState) || !result ? warnings : result.meta.warnings
}

/** The result was calculated with other settings than the ones shown. */
export const isOutdated = (state: MapState) => {
  const { result, resultKey, pendingKey, jobState } = currentRun(state)
  if (result === null) return false
  const key = calculationKey(requestOf(state))
  // Nothing to do while these very settings are being calculated.
  return key !== resultKey && !(isRunning(jobState) && key === pendingKey)
}

/** The result on the map is outdated, or about to be replaced. */
export const isFaded = (state: MapState) => {
  const { result, resultError, pendingKey, jobState } = currentRun(state)
  const arriving = jobState === 'SUCCESS' && pendingKey !== null && resultError === null
  return result !== null && (isRunning(jobState) || arriving || isOutdated(state))
}

const validRequest = (state: MapState) =>
  requestOf(state) !== null &&
  (state.searchMode === 'point' ||
    areaLimitError(state.searchPolygon, state.gridStepM, state.limits) === null)

export const canCalculate = (state: MapState) =>
  validRequest(state) && !isRunning(currentRun(state).jobState)

export const useMapStore = create<MapState>((set, get) => {
  const patch = (mode: SearchMode, changes: Partial<Run>) =>
    set((state) => ({ runs: { ...state.runs, [mode]: { ...state.runs[mode], ...changes } } }))

  // Layers on their way, by job and name.
  const loading = new Set<string>()

  const modeOf = (taskId: string) =>
    MODES.find((mode) => get().runs[mode].taskId === taskId)

  /** Stop the job of a mode on the server, if it still runs. */
  function stopJob(mode: SearchMode) {
    const { taskId, jobState } = get().runs[mode]
    if (taskId && isRunning(jobState)) void cancelJob(taskId).catch(() => {})
  }

  return {
    ...DEFAULT_SETTINGS,
    observer: null,
    goal: 'sky',
    minScore: null,
    maxBlockedDeg: null,
    palette: 'standard',
    compare: false,
    heatOpacity: 0.7,
    showPositions: false,
    farMeasure: 'distance',
    skyGoal: null,
    skyBody: 'Jupiter',
    skyDate: isoDay(new Date()),
    skyTime: '22:00',
    skyTurned: false,
    skyAt: null,
    night: loadNight(),
    selected: null,
    editingArea: false,
    settled: viewOfCone(DEFAULT_SETTINGS),

    searchMode: 'point',
    searchPolygon: null,
    draftVertices: [],
    estimatedPointCount: 0,
    sightTarget: null,
    sightHeight: 0,
    sightSelected: null,
    cameFrom: null,

    datasets: [],
    datasetsLoaded: false,
    dataset: null,
    limits: { max_area_points: 50_000, max_area_side_m: 40_000 },

    runs: { point: NEW_RUN, area: NEW_RUN, sight: NEW_RUN },
    legendVisibility: { green: true, yellow: true, red: true, grey: true },
    highlight: null,
    focus: null,
    ...NO_CHART_DIRECTION,
    ground: null,
    groundError: null,

    undo: null,
    seenNotes: [],
    notice: null,
    hover: null,

    set: (settings) =>
      set((state) => {
        // Turning the cone by hand ends following the date; a link brings its own goal.
        const turns = state.skyGoal !== null && !('skyGoal' in settings) &&
          ('azimuth' in settings || 'panoramicMode' in settings ||
            (state.skyGoal === 'planet' && 'targetAltitudeDeg' in settings))
        const far = settings.goal === 'far' && !('skyGoal' in settings)
        return {
          ...(turns && { skyTurned: true }),
          ...(far && { skyGoal: null, skyTurned: false }),
          ...((far || SKY_KEYS.some((key) => key in settings)) && { skyAt: null }),
          ...settings,
          estimatedPointCount: estimateGridPointCount(
            state.searchPolygon,
            settings.gridStepM ?? state.gridStepM,
          ),
        }
      }),

    chooseSkyGoal: (skyGoal) => {
      const preset = SKY_GOALS.find((goal) => goal.key === skyGoal)
      set({
        skyGoal, skyTurned: false, skyAt: null,
        ...(preset && { goal: 'sky', ...preset.settings }),
      })
    },
    followSky: () => get().chooseSkyGoal(get().skyGoal),
    setSkyAt: (skyAt) => set({ skyAt }),
    setNight: (night) => {
      saveNight(night)
      set({ night })
    },

    setSearchMode: (searchMode) => {
      if (searchMode === get().searchMode) return
      set({
        searchMode,
        draftVertices: [],
        notice: null,
        highlight: null,
        ...NO_CHART_DIRECTION,
      })
    },

    setSightTarget: (sightTarget) => set({ sightTarget, undo: null, notice: null }),
    setSightHeight: (sightHeight) => set({ sightHeight }),
    selectSight: (sightSelected) => set({ sightSelected }),
    lookBack: (result) => {
      const [lng, lat] = result.observer
      set({
        sightTarget: { lng, lat, summit: false },
        sightHeight: result.meta.settings.observer_height,
      })
      get().setSearchMode('sight')
    },

    checkSpot: async (lng, lat, azimuth) => {
      const from = get().searchMode
      if (from !== 'point') set({ cameFrom: from })
      get().setSearchMode('point')
      if (azimuth !== undefined) get().set({ azimuth, panoramicMode: false })
      set({ observer: [lng, lat], focus: { center: [lng, lat] } })
      await get().calculate()
    },

    openView: ({
      searchMode, vertices, dataset, observer, sightTarget, sightHeight, ...settings
    }) => {
      set({ undo: null })
      if (searchMode) get().setSearchMode(searchMode)
      if (sightTarget) {
        set({ sightTarget, sightHeight: sightHeight ?? 0, focus: { center: [sightTarget.lng, sightTarget.lat] } })
      }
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
    setChartAzimuth: (chartAzimuth) => {
      if (!get().chartPinned) set({ chartAzimuth })
    },
    pinChart: (azimuth) =>
      set((state) => ({
        chartAzimuth: azimuth,
        chartPinned: !(state.chartPinned && state.chartAzimuth === azimuth),
      })),
    releaseChart: () => set(NO_CHART_DIRECTION),

    setDataset: (dataset) => set({ dataset }),

    placeObserver: (lng, lat) => {
      const { datasets, dataset } = get()
      const selected = datasets.find((d) => d.filename === dataset)
      if (selected && !pointInCoverage(lng, lat, selected.coverage)) {
        set({ notice: 'No elevation data here. Click inside the dashed outline.' })
        return false
      }
      set({ observer: [lng, lat], notice: null, undo: null })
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
        undo: null,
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

    setArea: (vertices) => {
      if (vertices.length < 3) return
      set({ searchPolygon: null, draftVertices: vertices, undo: null, notice: null })
      get().finishArea()
    },

    removeVertex: (index) => {
      const ring = get().searchPolygon?.geometry.coordinates[0].slice(0, -1)
      if (!ring || ring.length <= 3) return
      get().setArea(ring.filter((_, i) => i !== index) as [number, number][])
    },

    undoDraftVertex: () =>
      set((state) => ({ draftVertices: state.draftVertices.slice(0, -1) })),

    setEditingArea: (editingArea) => set({ editingArea }),
    select: (selected) => set({ selected }),

    loadLayers: async (names = LAYER_NAMES) => {
      const { result, resultId, layers } = get().runs.area
      if (result?.type !== 'FeatureCollection' || !resultId) return
      const missing = names.filter(
        (name) => !layers[name] && !loading.has(`${resultId}/${name}`),
      )
      const replaced = () => get().runs.area.resultId !== resultId
      await Promise.all(missing.map(async (name) => {
        loading.add(`${resultId}/${name}`)
        try {
          const values = new LAYER_TYPES[name](await fetchLayer(resultId, name))
          if (replaced()) return
          if (values.length !== result.features.length * RAYS) {
            throw new Error('It does not fit the result.')
          }
          patch('area', { layers: { ...get().runs.area.layers, [name]: values }, layerError: null })
        } catch (error) {
          if (!replaced()) patch('area', { layerError: message(error) })
        } finally {
          loading.delete(`${resultId}/${name}`)
        }
      }))
    },

    toggleQuality: (key) =>
      set((state) => ({
        legendVisibility: { ...state.legendVisibility, [key]: !state.legendVisibility[key] },
      })),

    showNotice: (notice) => set({ notice }),
    setHover: (hover) => set({ hover }),

    calculate: async () => {
      const state = get()
      const request = requestOf(state)
      if (!request || !validRequest(state)) return
      const mode = state.searchMode
      set({ undo: null })
      stopJob(mode)
      const current = state.runs[mode].submission + 1
      const replaced = () => get().runs[mode].submission !== current
      // The old result stays until the new one has arrived.
      patch(mode, {
        ...NO_JOB, jobState: 'QUEUED', step: 'Sending…',
        pendingKey: calculationKey(request), submission: current,
      })
      try {
        const submitted =
          mode === 'area'
            ? await startAreaSearch(request as AreaSearchRequest)
            : mode === 'sight'
              ? await startSightSearch(request as SightRequest)
              : await startPointView(request as PointRequest)
        if (replaced()) {
          await cancelJob(submitted.task_id).catch(() => {})
          return
        }
        patch(mode, { taskId: submitted.task_id, warnings: submitted.warnings, step: 'Queued' })
      } catch (error) {
        if (replaced()) return
        patch(mode, { jobState: 'FAILURE', errorMessage: message(error) })
      }
    },

    cancel: async () => {
      const mode = get().searchMode
      const { taskId, submission } = get().runs[mode]
      if (!taskId) {
        // Still being sent: cancelled once the id arrives.
        patch(mode, { submission: submission + 1, jobState: 'CANCELLED', step: 'Cancelled' })
        return
      }
      try {
        get().applyJob(await cancelJob(taskId))
      } catch (error) {
        patch(mode, { errorMessage: `Could not cancel: ${message(error)}` })
      }
    },

    applyJob: (record) => {
      const mode = modeOf(record.id)
      if (!mode) return
      const { jobState, scoringSince } = get().runs[mode]
      if (jobState && FINAL_STATES.has(jobState)) return
      const scoring = mode !== 'point' && record.state === 'RUNNING' &&
        record.progress >= SCORING_START && record.progress < SCORING_END
      patch(mode, {
        workerMissing: record.state === 'QUEUED' && record.worker_available === false,
        scoringSince:
          scoringSince ?? (scoring ? { progress: record.progress, at: Date.now() } : null),
        jobState: record.state,
        progress: record.progress,
        step: record.step,
        errorMessage: record.error,
      })
      if (record.state === 'SUCCESS') {
        void get().loadResult(mode)
        // The server has a new speed for the expected time of the next search.
        if (mode === 'area') void get().refreshLimits()
      }
    },

    loseJob: (taskId, errorMessage) => {
      const mode = modeOf(taskId)
      if (mode) patch(mode, { jobState: 'FAILURE', errorMessage })
    },

    setConnected: (taskId, connected) => {
      const mode = modeOf(taskId)
      if (mode) patch(mode, { connectionLost: !connected })
    },

    loadResult: async (mode = get().searchMode) => {
      const { taskId, submission, pendingKey } = get().runs[mode]
      if (!taskId) return
      const replaced = () => get().runs[mode].submission !== submission
      patch(mode, { resultError: null })
      try {
        const result = await fetchResult(taskId)
        if (replaced()) return
        patch(mode, {
          result, resultKey: pendingKey, pendingKey: null,
          resultId: taskId, layers: {}, layerError: null,
        })
        // Turning the cone needs them; the others wait until something does.
        if (mode === 'area') {
          set({ selected: null, editingArea: false })
          void get().loadLayers(['angle'])
        }
        if (mode === 'sight') set({ sightSelected: null, editingArea: false })
        // These point into the result that was just replaced.
        if (mode === get().searchMode) set({ highlight: null, ...NO_CHART_DIRECTION })
      } catch (error) {
        if (replaced()) return
        patch(mode, { resultError: message(error) })
      }
    },

    // Hides the finished job; its result stays on the map.
    dismissJob: () => patch(get().searchMode, NO_JOB),

    reset: () => {
      const {
        observer, searchPolygon, draftVertices, estimatedPointCount, runs, sightTarget,
      } = get()
      const undo = {
        observer, searchPolygon, draftVertices, estimatedPointCount, runs, sightTarget,
      }
      const emptied = (mode: SearchMode): Run => {
        stopJob(mode)
        // The count goes on, so that late answers are still recognised.
        return { ...NEW_RUN, submission: get().runs[mode].submission + 1 }
      }
      set({
        undo,
        observer: null,
        searchPolygon: null,
        draftVertices: [],
        estimatedPointCount: 0,
        runs: { point: emptied('point'), area: emptied('area'), sight: emptied('sight') },
        sightTarget: null,
        sightSelected: null,
        selected: null,
        editingArea: false,
        highlight: null,
        ...NO_CHART_DIRECTION,
        notice: null,
      })
    },

    undoReset: () => {
      const { undo } = get()
      if (!undo) return
      const restored = (mode: SearchMode): Run => {
        const saved = undo.runs[mode]
        const submission = get().runs[mode].submission + 1
        // The reset stopped a running job on the server.
        return isRunning(saved.jobState)
          ? { ...saved, jobState: 'CANCELLED', step: 'Cancelled', submission }
          : { ...saved, submission }
      }
      const runs = { point: restored('point'), area: restored('area'), sight: restored('sight') }
      set({ ...undo, runs, undo: null })
      // A result that was on its way when the reset came.
      for (const mode of MODES) {
        const { jobState, pendingKey } = get().runs[mode]
        if (jobState === 'SUCCESS' && pendingKey !== null) void get().loadResult(mode)
      }
    },

    forgetUndo: () => set({ undo: null }),

    seeNotes: (codes) =>
      set((state) => ({ seenNotes: [...new Set([...state.seenNotes, ...codes])] })),

    refreshLimits: async () => {
      try {
        const { limits } = await fetchDatasets()
        if (limits) set({ limits })
      } catch {
        // Only the estimate stays as it was.
      }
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


const SETTLE_MS = 200
let settling: ReturnType<typeof setTimeout> | undefined

// The ranked list would flicker if it followed the cone while it is dragged.
useMapStore.subscribe((state, before) => {
  const view = viewOfCone(state)
  const old = viewOfCone(before)
  if (view.azimuth === old.azimuth && view.fov === old.fov && view.target === old.target) return
  clearTimeout(settling)
  settling = setTimeout(() => useMapStore.setState({ settled: view }), SETTLE_MS)
})
