import type { FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson'
import type { ServerFavourite } from './favourites'

export interface DatasetInfo {
  filename: string
  role: string | null
  crs: string | null
  cell_size_m: number | null
  coverage: Polygon | MultiPolygon
  bounds: [number, number, number, number]
}

export interface ServerLimits {
  max_area_points: number
  max_area_side_m: number
  /** Of the area searches so far; ``null`` before the first one. */
  rays_per_s?: number | null
}

interface ViewRequest {
  dataset: string
  azimuth: number
  fov: number
  target_altitude_deg: number
  horizon_km: number
  radius_km: number
  observer_height: number
  tree_height: number
  building_height: number
}

export interface PointRequest extends ViewRequest {
  lat: number
  lng: number
}

export interface AreaSearchRequest extends ViewRequest {
  search_area: Polygon
  grid_step_m: number
  skip_buildings_water: boolean
  skip_dense_forest: boolean
  max_path_distance_m: number | null
}

export interface SightTarget {
  lat: number
  lng: number
}

export interface SightRequest {
  dataset: string
  search_area: Polygon
  grid_step_m: number
  skip_buildings_water: boolean
  skip_dense_forest: boolean
  max_path_distance_m: number | null
  target: SightTarget
  target_height: number // above its ground
  summit: boolean // a named peak
  observer_height: number
  tree_height: number
  building_height: number
}

export interface Warning {
  code: string
  message: string
  params?: Record<string, unknown>
}

/** Result fields of one position. */
export interface ViewSummary {
  score: number | null
  /** Listed spots of an area result: the score with trees 5 m lower and higher. */
  score_range?: [number, number]
  known_fraction: number
  mean_horizon_deg: number | null
  worst_horizon_deg: number | null
  worst_azimuth: number | null
  checked_km: number
  view_distance_km: number
  largest_blocked_deg: number | null
  /** Area results only; ``null`` beyond 1 km or without path data. */
  path_distance_m?: number | null
  ground_m: number | null
  eye_m: number | null
  visible_km2?: number
  /** Area results only. */
  cell?: number // row * columns + column of the grid, row 0 in the north
  score_min?: number // unknown directions counted as blocked
  score_max?: number // and as open
}

export type AzimuthStatus = 'open' | 'tight' | 'blocked' | 'unknown'

export interface HorizonEntry {
  azimuth: number
  angle_deg: number | null
  blocker_km: number
  checked_km: number
  status: AzimuthStatus
  kind: number // what the highest point is, as in the ``kind`` layer
  farthest_km: number // farthest visible ground within the radius
  visible_km2: number // visible ground of this half degree
  assumed?: boolean // the obstacle has the default height
}

export interface AreaResult extends FeatureCollection<Point, ViewSummary> {
  /** Indices of the best features, for the two goals. */
  best: number[]
  best_view: number[]
  meta: {
    settings: AreaSearchRequest
    count: number
    skipped: Record<string, number>
    warnings: Warning[]
    grid: AreaGrid
    layers: { rays: number; types: Record<string, string> }
  }
}

export interface AreaGrid {
  step_m: number
  cols: number
  rows: number
  /** Outer edges: north-west, north-east, south-east, south-west. */
  corners: [number, number][]
}

/** Where the image of the visible ground lies. */
export interface GroundMeta {
  /** North-west, north-east, south-east, south-west. */
  corners: [number, number][]
  metres_per_pixel: number
}

/** A named peak around a point. ``visible`` is ``null`` where the data ends before it. */
export interface Peak {
  name: string
  height_m: number
  lng: number
  lat: number
  azimuth: number
  distance_km: number
  angle_deg: number
  visible: boolean | null
}

/** From which positions of an area the target is seen; one entry per position. */
export interface SightResult {
  type: 'Sight'
  target: SightTarget & { ground_m: number; height_m: number }
  cells: number[] // row * columns + column of the grid, row 0 in the north
  states: number[] // 0 visible, 1 barely, 2 hidden, 3 unknown
  missed_m: (number | null)[] // how far below the line of sight the target stays
  meta: {
    settings: SightRequest
    count: number
    skipped: Record<string, number>
    warnings: Warning[]
    grid: AreaGrid
  }
}

export interface PointView {
  type: 'PointView'
  observer: [number, number]
  ground_m: number
  eye_m: number
  relief_m: number // ground above the average within 1 km
  summary: ViewSummary
  horizon: HorizonEntry[]
  peaks?: Peak[] // not in results from before 0.11
  path_distance_m?: number | null
  samples: FeatureCollection<Point> // empty unless a request asks for dots
  meta: {
    settings: PointRequest
    count: number
    display_spacing_m: number // widened when there would be too many dots
    peaks_limited?: boolean // no OpenStreetMap file covers part of the check distance
    warnings: Warning[]
    ground: GroundMeta
  }
}

export type AnalysisResult = AreaResult | PointView | SightResult

export type JobState = 'QUEUED' | 'RUNNING' | 'SUCCESS' | 'FAILURE' | 'CANCELLED'

export interface JobRecord {
  id: string
  kind: 'point' | 'area' | 'sight' | 'import' | 'prepare'
  state: JobState
  progress: number
  step: string
  error: string | null
  created_at: number
  updated_at: number
  /** Queued jobs only. */
  worker_available?: boolean | null
}

export interface Submitted {
  task_id: string
  warnings: Warning[]
}

const API_BASE = '/api'

export class ApiError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** FastAPI's ``detail``: a message, or a list of validation errors. */
function detailMessage(detail: unknown): string | null {
  if (typeof detail === 'string') return detail
  if (!Array.isArray(detail)) return null
  return detail
    .map((item: { loc?: unknown[]; msg?: string }) => {
      const field = item.loc?.filter((part) => part !== 'body').join('.')
      return field ? `${field}: ${item.msg}` : item.msg
    })
    .join('; ')
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init)
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null
    throw new ApiError(
      detailMessage(body?.detail) ?? `Request failed: ${response.status}`,
      response.status,
    )
  }
  return (await response.json()) as T
}

const post = <T>(path: string, body?: object) =>
  request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })

export const fetchDatasets = () =>
  request<{ datasets: DatasetInfo[]; limits?: ServerLimits }>('/viewshed/datasets')

export const startPointView = (params: PointRequest) => post<Submitted>('/viewshed/point', params)

export const startAreaSearch = (params: AreaSearchRequest) =>
  post<Submitted>('/viewshed/area-search', params)

export const startSightSearch = (params: SightRequest) =>
  post<Submitted>('/viewshed/sight', params)

export const fetchResult = (taskId: string) =>
  request<AnalysisResult>(`/viewshed/result/${taskId}`)

/** One array of an area result, as named in ``meta.layers``. */
export async function fetchLayer(taskId: string, layer: string): Promise<ArrayBuffer> {
  const response = await fetch(`${API_BASE}/viewshed/result/${taskId}/layers/${layer}`)
  if (!response.ok) throw new ApiError(`Request failed: ${response.status}`, response.status)
  return response.arrayBuffer()
}

export const fetchJob = (taskId: string) => request<JobRecord>(`/viewshed/status/${taskId}`)

export const cancelJob = (taskId: string) => post<JobRecord>(`/viewshed/cancel/${taskId}`)

export const fetchElevation = (lng: number, lat: number, dataset: string) =>
  request<{ elevation: number | null }>(
    `/viewshed/elevation?lng=${lng}&lat=${lat}&dataset=${encodeURIComponent(dataset)}`,
  )

export const terrainTileUrl = (dataset: string) =>
  `${API_BASE}/viewshed/terrain/${encodeURIComponent(dataset)}/{z}/{x}/{y}.png`

// ---- Data manager ----------------------------------------------------------

export interface ImportFile {
  name: string
  type: 'raster' | 'vector'
  size: number
  job: JobRecord | null // the latest import of this file
}

export interface ImportOptions {
  filename: string
  crs?: string
  role?: 'detail' | 'far' | 'surface'
}

export interface ImportedDataset {
  filename: string
  kind: 'elevation' | 'obstacles' | 'surface'
  role: string | null
  cell_size_m: number | null
  size_bytes: number | null
  coverage: Polygon | MultiPolygon
  stats: { counts?: Record<string, number> } | null
  imported_at: string
}

export interface Place {
  name: string
  kind: 'city' | 'town' | 'village' | 'hamlet' | 'peak'
  ele: number | null
  lng: number
  lat: number
}

export const searchPlaces = (text: string, signal?: AbortSignal) =>
  request<{ places: Place[] }>(`/viewshed/places?q=${encodeURIComponent(text)}&limit=8`, {
    signal,
  })

export const scanImports = () =>
  request<{ files: ImportFile[]; preparing?: JobRecord | null }>('/ingest/scan')

export const startImport = (options: ImportOptions) =>
  post<{ task_id: string }>('/ingest/start', options)

export const fetchImportedDatasets = (horizonKm: number) =>
  request<{ datasets: ImportedDataset[]; warnings?: Warning[] }>(
    `/ingest/datasets?horizon_km=${horizonKm}`,
  )

export const deleteDataset = (filename: string) =>
  request<{ deleted: string }>(`/ingest/datasets/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  })

const heightPath = (osmType: string, osmId: number) => `/ingest/heights/${osmType}/${osmId}`

export const setHeight = (osmType: string, osmId: number, height: number) =>
  request<{ height: number }>(heightPath(osmType, osmId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ height }),
  })

export const removeHeight = (osmType: string, osmId: number) =>
  request<{ height: null }>(heightPath(osmType, osmId), { method: 'DELETE' })

/** Absolute, because MapLibre loads vector tiles in a worker. */
export const obstacleTileUrl = (version: string) =>
  `${location.origin}${API_BASE}/viewshed/obstacles/{z}/{x}/{y}.pbf?v=${encodeURIComponent(version)}`

// ---- Favourites ------------------------------------------------------------

export type Seen = 'open' | 'partly' | 'blocked'

export interface FavouriteChange {
  name?: string
  view?: string
  note?: string | null
  visited_on?: string | null // 'YYYY-MM-DD'
  seen?: Seen | null
}

const json = <T>(method: string, path: string, body?: object) =>
  request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })

export const fetchFavourites = () =>
  request<{ favourites: ServerFavourite[] }>('/favourites')

export const addServerFavourite = (favourite: { name: string; view: string }) =>
  json<ServerFavourite>('POST', '/favourites', favourite)

export const changeFavourite = (id: number, change: FavouriteChange) =>
  json<ServerFavourite>('PATCH', `/favourites/${id}`, change)

export const deleteFavourite = (id: number) =>
  json<{ deleted: number }>('DELETE', `/favourites/${id}`)
