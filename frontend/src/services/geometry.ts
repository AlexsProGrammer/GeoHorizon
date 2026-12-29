import type { Feature, FeatureCollection, LineString, MultiPolygon, Polygon } from 'geojson'
import type { AzimuthStatus, HorizonEntry } from './api'

const EARTH_RADIUS_KM = 6371
const METERS_PER_KM = 1000
const EARTH_RADIUS_M = 6371000

export function destinationPoint(
  lng: number,
  lat: number,
  distanceMeters: number,
  bearingDeg: number,
): [number, number] {
  const radLat = (lat * Math.PI) / 180
  const radLng = (lng * Math.PI) / 180
  const bearing = (bearingDeg * Math.PI) / 180
  const angularDistance = distanceMeters / EARTH_RADIUS_M

  const lat2 = Math.asin(
    Math.sin(radLat) * Math.cos(angularDistance) +
      Math.cos(radLat) * Math.sin(angularDistance) * Math.cos(bearing),
  )
  const lon2 =
    radLng +
    Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(radLat),
      Math.cos(angularDistance) - Math.sin(radLat) * Math.sin(lat2),
    )

  return [(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]
}

/**
 * Build a GeoJSON Polygon feature from an ordered list of vertices.
 * The polygon ring is closed automatically if not already.
 */
export function buildPolygonFeature(
  vertices: [number, number][],
): Feature<Polygon> {
  const ring = vertices.length >= 3 ? [...vertices] : [[0, 0]]
  const first = ring[0]
  const last = ring[ring.length - 1]
  if (last[0] !== first[0] || last[1] !== first[1]) {
    ring.push(first)
  }
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [ring] },
  }
}

/**
 * The cone preview: it starts at ``(lng, lat)``, points toward ``azimuth``
 * (degrees from true north) and spans ``fov`` degrees. 360° is a full circle.
 */
export function buildConePolygon(
  lng: number,
  lat: number,
  radiusKm: number,
  azimuth: number,
  fov: number,
  numPoints = 64,
): Feature<Polygon> {
  const radiusMeters = radiusKm * 1000
  const full = fov >= 360
  const from = full ? 0 : azimuth - fov / 2
  const span = full ? 360 : fov

  const coords: [number, number][] = []
  for (let i = 0; i <= numPoints; i++) {
    coords.push(destinationPoint(lng, lat, radiusMeters, from + (span * i) / numPoints))
  }
  if (full) coords[numPoints] = coords[0]
  else coords.unshift([lng, lat]), coords.push([lng, lat])

  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [coords] },
  }
}

/** An arc clockwise from ``startAzimuth`` to ``endAzimuth``. */
export function buildArcSegment(
  lng: number,
  lat: number,
  radiusKm: number,
  startAzimuth: number,
  endAzimuth: number,
): Feature<LineString> {
  const end = endAzimuth < startAzimuth ? endAzimuth + 360 : endAzimuth
  const span = end - startAzimuth
  const steps = Math.max(2, Math.ceil(span / 2))
  const coords: [number, number][] = []
  for (let i = 0; i <= steps; i++) {
    coords.push(destinationPoint(lng, lat, radiusKm * 1000, startAzimuth + (span * i) / steps))
  }
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: coords },
  }
}

export interface ArcProperties {
  status: AzimuthStatus
  from: number
  to: number
}

/** Angle between the rays of a horizon; they are evenly spaced, clockwise. */
export function horizonStep(horizon: HorizonEntry[]): number {
  if (horizon.length < 2) return 0.5
  return (horizon[1].azimuth - horizon[0].azimuth + 360) % 360
}

/**
 * One arc per run of equal status. Each azimuth covers half a step to both
 * sides, so an end angle is never wrapped.
 */
export function buildHorizonArcs(
  lng: number,
  lat: number,
  radiusKm: number,
  horizon: HorizonEntry[],
): FeatureCollection<LineString, ArcProperties> {
  const step = horizonStep(horizon)
  const features: Feature<LineString, ArcProperties>[] = []
  let first = 0
  for (let i = 1; i <= horizon.length; i++) {
    if (i < horizon.length && horizon[i].status === horizon[first].status) continue
    const from = horizon[first].azimuth - step / 2
    const to = from + (i - first) * step
    features.push({
      ...buildArcSegment(lng, lat, radiusKm, from, to),
      properties: { status: horizon[first].status, from, to },
    })
    first = i
  }
  return { type: 'FeatureCollection', features }
}

/** Initial bearing from the first to the second position, 0–360°. */
export function bearingDeg(from: [number, number], to: [number, number]): number {
  const rad = Math.PI / 180
  const lat1 = from[1] * rad
  const lat2 = to[1] * rad
  const dLng = (to[0] - from[0]) * rad
  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (Math.atan2(y, x) / rad + 360) % 360
}

export function nearestHorizonEntry(horizon: HorizonEntry[], azimuth: number): HorizonEntry | null {
  const distance = (a: number) => Math.abs(((a - azimuth + 540) % 360) - 180)
  return horizon.reduce<HorizonEntry | null>(
    (best, entry) => (!best || distance(entry.azimuth) < distance(best.azimuth) ? entry : best),
    null,
  )
}

/** Whether a position lies inside a (multi)polygon, holes excluded. */
export function pointInCoverage(
  lng: number,
  lat: number,
  coverage: Polygon | MultiPolygon,
): boolean {
  const polygons = coverage.type === 'Polygon' ? [coverage.coordinates] : coverage.coordinates
  return polygons.some((rings) => {
    // Even-odd rule over all rings, so that holes count as outside.
    let inside = false
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [x1, y1] = ring[i]
        const [x2, y2] = ring[j]
        if (y1 > lat !== y2 > lat && lng < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) {
          inside = !inside
        }
      }
    }
    return inside
  })
}

/** Area-weighted centre of the outer ring, or the mean of the vertices. */
export function polygonCentre(vertices: [number, number][]): [number, number] | null {
  if (!vertices.length) return null
  // Relative to the first vertex, so that small polygons keep their precision.
  const [ox, oy] = vertices[0]
  let cx = 0
  let cy = 0
  let area = 0
  for (let i = 0; i < vertices.length; i++) {
    const x1 = vertices[i][0] - ox
    const y1 = vertices[i][1] - oy
    const x2 = vertices[(i + 1) % vertices.length][0] - ox
    const y2 = vertices[(i + 1) % vertices.length][1] - oy
    const cross = x1 * y2 - x2 * y1
    area += cross
    cx += (x1 + x2) * cross
    cy += (y1 + y2) * cross
  }
  if (Math.abs(area) > 1e-12) return [ox + cx / (3 * area), oy + cy / (3 * area)]
  return [
    vertices.reduce((sum, v) => sum + v[0], 0) / vertices.length,
    vertices.reduce((sum, v) => sum + v[1], 0) / vertices.length,
  ]
}

/**
 * Compute the area (in km²) of a GeoJSON polygon on the WGS84 sphere using
 * spherical excess. Returns the absolute area of the outer ring.
 */
export function polygonAreaKm2(polygon: Feature<Polygon>): number {
  const ring = polygon.geometry.coordinates[0]
  if (!ring || ring.length < 3) return 0

  let total = 0
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const [lng1, lat1] = ring[i]
    const [lng2, lat2] = ring[(i + 1) % n]
    total +=
      ((lng2 - lng1) * Math.PI) / 180 *
      (2 + Math.sin((lat1 * Math.PI) / 180) + Math.sin((lat2 * Math.PI) / 180))
  }
  return Math.abs((total * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2)
}

/**
 * Estimate how many grid points a grid-step area search will sample.
 * ``points = area_km2 * 1e6 / (grid_step_m ^ 2)``; returns 0 when no polygon
 * or step is available.
 */
export function estimateGridPointCount(
  polygon: Feature<Polygon> | null,
  gridStepM: number,
): number {
  if (!polygon || gridStepM <= 0) return 0
  const areaKm2 = polygonAreaKm2(polygon)
  return Math.round((areaKm2 * METERS_PER_KM * METERS_PER_KM) / (gridStepM * gridStepM))
}

/** Great-circle distance between two ``[lng, lat]`` positions. */
export function distanceM(a: number[], b: number[]): number {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h))
}

const UNCOVERED_CELLS = 100

/**
 * The part of ``area`` outside every coverage, as horizontal strips of a grid
 * over the area: exact enough to draw it, without a geometry library.
 */
export function uncoveredArea(
  area: Polygon,
  covered: (Polygon | MultiPolygon)[],
): MultiPolygon | null {
  const ring = area.coordinates[0]
  if (!ring?.length) return null
  const xs = ring.map((v) => v[0])
  const ys = ring.map((v) => v[1])
  const west = Math.min(...xs)
  const south = Math.min(...ys)
  const width = (Math.max(...xs) - west) / UNCOVERED_CELLS
  const height = (Math.max(...ys) - south) / UNCOVERED_CELLS

  const strips: MultiPolygon['coordinates'] = []
  for (let row = 0; row < UNCOVERED_CELLS; row++) {
    const lat = south + (row + 0.5) * height
    let start: number | null = null
    for (let column = 0; column <= UNCOVERED_CELLS; column++) {
      const lng = west + (column + 0.5) * width
      const bare =
        column < UNCOVERED_CELLS &&
        pointInCoverage(lng, lat, area) &&
        !covered.some((c) => pointInCoverage(lng, lat, c))
      if (bare) start ??= column
      else if (start !== null) {
        const [x1, x2] = [west + start * width, west + column * width]
        const [y1, y2] = [south + row * height, south + (row + 1) * height]
        strips.push([[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]])
        start = null
      }
    }
  }
  return strips.length ? { type: 'MultiPolygon', coordinates: strips } : null
}

/** Corners of a circle, for a search area around a point. */
export function circleAround(
  [lng, lat]: [number, number], radiusM: number, corners = 32,
): [number, number][] {
  return Array.from({ length: corners }, (_, i) =>
    destinationPoint(lng, lat, radiusM, (360 * i) / corners))
}

/** Whether two sides of an outline cross. ``closed``: the last corner joins the first. */
export function selfIntersects(vertices: [number, number][], closed = true): boolean {
  const n = vertices.length
  const sides = closed ? n : n - 1
  const side = (a: number[], b: number[], c: number[]) =>
    Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
  for (let i = 0; i < sides; i++) {
    for (let j = i + 2; j < sides; j++) {
      if (closed && i === 0 && j === n - 1) continue // they share a corner
      const [a, b] = [vertices[i], vertices[(i + 1) % n]]
      const [c, d] = [vertices[j], vertices[(j + 1) % n]]
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true
    }
  }
  return false
}
