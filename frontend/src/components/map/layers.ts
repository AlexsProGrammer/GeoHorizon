/** Map sources, their styles, and the functions that fill them. */

import maplibregl from 'maplibre-gl'
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson'
import {
  obstacleTileUrl,
  terrainTileUrl,
  type AnalysisResult,
  type HorizonEntry,
  type ImportedDataset,
} from '../../services/api'
import {
  buildConePolygon,
  buildHorizonArcs,
  buildPolygonFeature,
  polygonCentre,
} from '../../services/geometry'
import {
  ARC_CATEGORY,
  SCORE_CATEGORY,
  areaFilter,
  byQuality,
  colorByQuality,
  goalCategory,
  visibilityFilter,
  type Goal,
  type QualityVisibility,
  type SpotFilters,
} from '../../services/quality'

export const LAYERS = { areaDots: 'gh-result', arcs: 'gh-horizon-arc' }

const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }
const OUTDATED_OPACITY = 0.3

type Expression = maplibregl.ExpressionSpecification

/** Small without outline when zoomed out, so that neighbouring dots stay readable. */
function byZoom(far: number, near: number, value: (scale: number) => Expression): Expression {
  return [
    'interpolate', ['linear'], ['zoom'], far, value(0.35), near, value(1),
  ] as unknown as Expression
}

// Size and outline differ too, because red and green look alike to many people.
const dotPaint = (category: Expression, radius: number, far: number, near: number) =>
  ({
    'circle-color': colorByQuality(category),
    'circle-radius': byZoom(far, near, (scale) =>
      byQuality(category, {
        green: (radius + 1) * scale,
        yellow: radius * scale,
        red: (radius - 1) * scale,
        grey: (radius - 2) * scale,
      }),
    ),
    'circle-stroke-color': byQuality(category, {
      green: '#14532d',
      yellow: '#ffffff',
      red: '#111827',
      grey: '#4b5563',
    }),
    'circle-stroke-width': byZoom(far, near, (scale) => {
      const outline = scale < 1 ? 0 : 1
      return byQuality(category, {
        green: outline,
        yellow: 1.5 * outline,
        red: 2 * outline,
        grey: outline,
      })
    }),
  }) as maplibregl.CircleLayerSpecification['paint']

/** Result layers go below the names of the base map. */
const firstNames = (map: maplibregl.Map) =>
  map.getStyle().layers.find((layer) => layer.type === 'symbol')?.id

function addShape(map: maplibregl.Map, id: string, color: string, opacity: number) {
  const below = firstNames(map)
  map.addSource(id, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: `${id}-fill`, type: 'fill', source: id,
    paint: { 'fill-color': color, 'fill-opacity': opacity },
  }, below)
  map.addLayer({
    id: `${id}-line`, type: 'line', source: id,
    paint: { 'line-color': color, 'line-width': 2 },
  }, below)
}

/** Diagonal lines, for areas without obstacle data. */
function hatchImage(size = 8): ImageData {
  const image = new ImageData(size, size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((x + y) % size < 2) image.data.set([120, 53, 15, 160], 4 * (y * size + x))
    }
  }
  return image
}

export function addOverlays(map: maplibregl.Map) {
  const below = firstNames(map)
  addShape(map, 'gh-elevation-coverage', '#7c3aed', 0.08)
  addShape(map, 'gh-obstacle-coverage', '#b45309', 0.08)
  addShape(map, 'gh-surface-coverage', '#0e7490', 0.12)
  map.addSource('gh-coverage', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-coverage', type: 'line', source: 'gh-coverage',
    paint: { 'line-color': '#52525b', 'line-width': 2, 'line-dasharray': [3, 2] },
  }, below)
  addShape(map, 'gh-cone', '#1e78ff', 0.18)
  addShape(map, 'gh-search', '#10b981', SEARCH_FILL_OPACITY)
  addShape(map, 'gh-draft', '#f97316', 0.22)
  map.addImage('gh-hatch', hatchImage())
  map.addSource('gh-uncovered', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-uncovered', type: 'fill', source: 'gh-uncovered',
    // Without antialiasing no seams show between the strips.
    paint: { 'fill-pattern': 'gh-hatch', 'fill-antialias': false },
  }, below)
  map.addSource('gh-handle-line', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-handle-line', type: 'line', source: 'gh-handle-line',
    paint: { 'line-color': '#1e78ff', 'line-width': 2 },
  }, below)

  map.addSource(LAYERS.arcs, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: LAYERS.arcs, type: 'line', source: LAYERS.arcs,
    paint: {
      'line-color': colorByQuality(ARC_CATEGORY),
      'line-width': byQuality(ARC_CATEGORY, { green: 5, yellow: 5, red: 8, grey: 5 }),
    },
  }, below)
  // Above the arcs, so that what is outside the cone is dimmed with the image.
  map.addSource('gh-mask', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-mask', type: 'fill', source: 'gh-mask',
    paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.55 },
  }, below)
  map.addSource('gh-ray', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-ray', type: 'line', source: 'gh-ray',
    paint: { 'line-color': '#18181b', 'line-width': 2 },
  }, below)
  // The obstacle at the end of the line.
  map.addLayer({
    id: 'gh-ray-end', type: 'circle', source: 'gh-ray', filter: ['==', ['geometry-type'], 'Point'],
    paint: {
      'circle-radius': 6, 'circle-color': '#ffffff',
      'circle-stroke-color': '#18181b', 'circle-stroke-width': 3,
    },
  }, below)
  map.addSource('gh-sky', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-sky-year', type: 'line', source: 'gh-sky', filter: ['==', ['get', 'year'], true],
    paint: { 'line-color': '#b45309', 'line-width': 1, 'line-dasharray': [4, 3] },
  }, below)
  map.addLayer({
    id: 'gh-sky-now', type: 'line', source: 'gh-sky', filter: ['==', ['get', 'year'], false],
    paint: { 'line-color': '#d97706', 'line-width': 3 },
  }, below)
  map.addSource(LAYERS.areaDots, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: LAYERS.areaDots, type: 'circle', source: LAYERS.areaDots,
    paint: dotPaint(SCORE_CATEGORY, 6, 10, 14),
  }, below)
}

function setData(map: maplibregl.Map, id: string, data: Feature<Geometry> | FeatureCollection | null) {
  map.getSource<maplibregl.GeoJSONSource>(id)?.setData(data ?? EMPTY)
}

export function setCone(
  map: maplibregl.Map,
  centre: [number, number] | null,
  radiusKm: number,
  azimuth: number,
  fov: number,
  outlineOnly = false, // so that it does not cover a result
) {
  map.setPaintProperty('gh-cone-fill', 'fill-opacity', outlineOnly ? 0 : 0.18)
  setData(
    map,
    'gh-cone',
    centre && buildConePolygon(centre[0], centre[1], radiusKm, azimuth, fov),
  )
}

/** Where the cone preview starts: the observer, or the middle of the area. */
export function previewCentre(
  mode: 'point' | 'area',
  observer: [number, number] | null,
  polygon: Feature<Polygon> | null,
  draft: [number, number][],
): [number, number] | null {
  if (mode === 'point') return observer
  if (polygon) {
    return polygonCentre(polygon.geometry.coordinates[0].slice(0, -1) as [number, number][])
  }
  return draft.length >= 2 ? polygonCentre(draft) : null
}

export function setArea(
  map: maplibregl.Map,
  polygon: Feature<Polygon> | null,
  draft: [number, number][],
) {
  setData(map, 'gh-search', polygon)
  setData(
    map,
    'gh-draft',
    draft.length >= 3
      ? buildPolygonFeature(draft)
      : draft.length === 2
        ? { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: draft } }
        : null,
  )
}

export function setResult(
  map: maplibregl.Map,
  result: AnalysisResult | null,
  horizon?: HorizonEntry[], // of a point result, rated for the cone's target
) {
  const point = result?.type === 'PointView' ? result : null
  setData(map, LAYERS.areaDots, result?.type === 'FeatureCollection' ? result : null)
  setData(
    map,
    LAYERS.arcs,
    point &&
      buildHorizonArcs(
        point.observer[0],
        point.observer[1],
        point.meta.settings.radius_km,
        horizon ?? point.horizon,
      ),
  )
}

/** How the result is shown; changing this needs no new calculation. */
export interface ResultStyle extends SpotFilters {
  visibility: QualityVisibility
  outdated: boolean
  goal: Goal
  radiusKm: number // the radius the result was calculated with
}

export function setResultStyle(map: maplibregl.Map, style: ResultStyle) {
  const category = goalCategory(style.goal, style.radiusKm)
  const paint = dotPaint(category, 6, 10, 14) as Record<string, unknown>
  for (const [property, value] of Object.entries(paint)) {
    map.setPaintProperty(LAYERS.areaDots, property, value)
  }
  map.setFilter(LAYERS.areaDots, areaFilter(category, style.visibility, style))
  map.setFilter(LAYERS.arcs, visibilityFilter(ARC_CATEGORY, style.visibility))

  const opacity = style.outdated ? OUTDATED_OPACITY : 1
  map.setPaintProperty(LAYERS.areaDots, 'circle-opacity', opacity)
  map.setPaintProperty(LAYERS.areaDots, 'circle-stroke-opacity', opacity)
  map.setPaintProperty(LAYERS.arcs, 'line-opacity', opacity)
}

/** The line of the direction picked in the horizon chart, with its obstacle. */
export function setRay(map: maplibregl.Map, line: [number, number][] | null) {
  setData(map, 'gh-ray', line && {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: line.at(-1)! } },
    ],
  })
}

/** Dim everything outside the cone: the rest of the circle, a little wider than the arcs. */
export function setMask(
  map: maplibregl.Map,
  centre: [number, number] | null,
  radiusKm: number,
  azimuth: number,
  fov: number,
) {
  setData(map, 'gh-mask', centre && fov < 360
    ? buildConePolygon(centre[0], centre[1], radiusKm * 1.05, azimuth + 180, 360 - fov)
    : null)
}

/** Towards the object now, and towards the sun on the longest and shortest day. */
export function setSkyLines(
  map: maplibregl.Map,
  lines: { now: [number, number][]; year: [number, number][][] } | null,
) {
  const feature = (coordinates: [number, number][], year: boolean): Feature => ({
    type: 'Feature', properties: { year }, geometry: { type: 'LineString', coordinates },
  })
  setData(map, 'gh-sky', lines && {
    type: 'FeatureCollection',
    features: [...lines.year.map((l) => feature(l, true)), feature(lines.now, false)],
  })
}

/** Without a fade, which the 3D terrain would catch half-way. */
export function setNow(map: maplibregl.Map, layer: string, property: string, value: unknown) {
  map.setPaintProperty(layer, `${property}-transition`, { duration: 0 })
  map.setPaintProperty(layer, property, value)
}

/** No bright areas at night: what dims outside the cone, and the light of the hills. */
export function setNightOverlays(map: maplibregl.Map, night: boolean) {
  setNow(map, 'gh-mask', 'fill-color', night ? '#000000' : '#ffffff')
  if (map.getLayer('gh-hillshade')) {
    setNow(map, 'gh-hillshade', 'hillshade-highlight-color', night ? '#3f3f46' : '#ffffff')
  }
}

export const OBSTACLE_LAYERS = [
  { id: 'gh-obstacles-vegetation', sourceLayer: 'vegetation', color: '#15803d' },
  { id: 'gh-obstacles-buildings', sourceLayer: 'buildings', color: '#9a3412' },
]

function coverageOf(datasets: ImportedDataset[], kind: ImportedDataset['kind']): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: datasets
      .filter((d) => d.kind === kind)
      .map((d) => ({ type: 'Feature', properties: {}, geometry: d.coverage })),
  }
}

export function setDataLayers(
  map: maplibregl.Map,
  datasets: ImportedDataset[],
  show: {
    showElevation: boolean
    showObstacleCoverage: boolean
    showObstacles: boolean
    showMeasured: boolean
  },
  heightsRevision: number,
) {
  setData(map, 'gh-surface-coverage', show.showMeasured ? coverageOf(datasets, 'surface') : null)
  setData(map, 'gh-elevation-coverage', show.showElevation ? coverageOf(datasets, 'elevation') : null)
  setData(
    map,
    'gh-obstacle-coverage',
    show.showObstacleCoverage ? coverageOf(datasets, 'obstacles') : null,
  )

  // An import or a deletion changes the version, so that cached tiles are not shown.
  const version = datasets
    .filter((d) => d.kind === 'obstacles')
    .map((d) => d.imported_at)
    .sort()
    .concat(String(heightsRevision))
    .join(',')
  const source = `gh-obstacles-${version}`
  const present = map.getLayer(OBSTACLE_LAYERS[0].id)
  if (present && (!show.showObstacles || present.source !== source)) {
    const old = present.source
    OBSTACLE_LAYERS.forEach((layer) => map.removeLayer(layer.id))
    map.removeSource(old)
  }
  if (!show.showObstacles || map.getSource(source)) return
  map.addSource(source, { type: 'vector', tiles: [obstacleTileUrl(version)], minzoom: 12, maxzoom: 15 })
  for (const layer of OBSTACLE_LAYERS) {
    map.addLayer(
      {
        id: layer.id, type: 'fill', source, 'source-layer': layer.sourceLayer, minzoom: 12,
        paint: { 'fill-color': layer.color, 'fill-opacity': 0.45 },
      },
      // Above the image of the visible ground.
      LAYERS.arcs,
    )
  }
}

export function setCoverage(map: maplibregl.Map, coverage: Polygon | MultiPolygon | null) {
  setData(map, 'gh-coverage', coverage && { type: 'Feature', properties: {}, geometry: coverage })
}

export function setTerrain(map: maplibregl.Map, dataset: string | null, exaggeration: number) {
  const id = dataset ? `terrain-${dataset}` : null
  const active = map.getTerrain()?.source
  if (id && !map.getSource(id)) {
    map.addSource(id, {
      type: 'raster-dem',
      tiles: [terrainTileUrl(dataset!)],
      tileSize: 256,
      maxzoom: 15,
      encoding: 'mapbox',
    })
  }
  map.setTerrain(id ? { source: id, exaggeration } : null)
  if (active && active !== id && map.getSource(active)) map.removeSource(active)
}

export function setUncovered(map: maplibregl.Map, uncovered: MultiPolygon | null) {
  setData(map, 'gh-uncovered', uncovered && { type: 'Feature', properties: {}, geometry: uncovered })
}

export function setHandleLine(map: maplibregl.Map, line: [number, number][] | null) {
  setData(map, 'gh-handle-line', line && {
    type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line },
  })
}

const HEAT = 'gh-heat'
const SIGHT = 'gh-sight'
const GROUND = 'gh-ground'
const SEARCH_FILL_OPACITY = 0.14
let heatOpacity = 0.7
let sightOpacity = 0.7
let groundOpacity = 1

const padded = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>()

/**
 * MapLibre 5 draws a square canvas with a power-of-two side black: it asks for
 * mipmaps that it never makes. One transparent column avoids that.
 */
function uploadable(
  canvas: HTMLCanvasElement, corners: [number, number][],
): [HTMLCanvasElement, [number, number][]] {
  const { width, height } = canvas
  if (width !== height || (width & (width - 1)) !== 0) return [canvas, corners]
  const copy = padded.get(canvas) ?? document.createElement('canvas')
  padded.set(canvas, copy)
  copy.width = width + 1
  copy.height = height
  copy.getContext('2d')!.drawImage(canvas, 0, 0)
  // The east corners move out by that column.
  const [nw, ne, se, sw] = corners
  const out = (from: number[], to: number[]): [number, number] =>
    [to[0] + (to[0] - from[0]) / width, to[1] + (to[1] - from[1]) / width]
  return [copy, [nw, out(nw, ne), out(sw, se), sw]]
}

/** Draw ``image`` with its corners at ``corners``, below the outlines and names. */
function setImage(
  map: maplibregl.Map, id: string, image: HTMLCanvasElement, at: [number, number][],
  opacity: number,
) {
  const [canvas, corners] = uploadable(image, at)
  const coordinates = corners as maplibregl.Coordinates
  let source = map.getSource<maplibregl.CanvasSource>(id)
  if (source && source.canvas !== canvas) removeImage(map, id)
  if (!map.getSource(id)) {
    map.addSource(id, { type: 'canvas', canvas, coordinates, animate: false })
    map.addLayer({
      id, type: 'raster', source: id,
      paint: {
        'raster-resampling': 'nearest', 'raster-fade-duration': 0, 'raster-opacity': opacity,
      },
    }, 'gh-cone-fill')
    return
  }
  source = map.getSource<maplibregl.CanvasSource>(id)!
  source.play() // uploads the canvas
  source.pause()
  // Also tells the 3D terrain to draw it again.
  source.setCoordinates(coordinates)
}

function removeImage(map: maplibregl.Map, id: string) {
  if (!map.getSource(id)) return
  map.removeLayer(id)
  map.removeSource(id)
}

function setImageOpacity(map: maplibregl.Map, id: string, opacity: number) {
  if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', opacity)
}

export function setHeatmap(
  map: maplibregl.Map, canvas: HTMLCanvasElement, corners: [number, number][],
) {
  setImage(map, HEAT, canvas, corners, heatOpacity)
  tintSearch(map)
}

/** The green fill of the search area would tint the colours of an image. */
function tintSearch(map: maplibregl.Map) {
  const covered = map.getSource(HEAT) || map.getSource(SIGHT)
  map.setPaintProperty('gh-search-fill', 'fill-opacity', covered ? 0 : SEARCH_FILL_OPACITY)
}

export function setSight(
  map: maplibregl.Map, canvas: HTMLCanvasElement, corners: [number, number][],
) {
  setImage(map, SIGHT, canvas, corners, sightOpacity)
  tintSearch(map)
}

export function removeSight(map: maplibregl.Map) {
  if (!map.getSource(SIGHT)) return
  removeImage(map, SIGHT)
  tintSearch(map)
}

export function setSightOpacity(map: maplibregl.Map, opacity: number) {
  sightOpacity = opacity
  setImageOpacity(map, SIGHT, opacity)
}

export function removeHeatmap(map: maplibregl.Map) {
  if (!map.getSource(HEAT)) return
  removeImage(map, HEAT)
  tintSearch(map)
}

export function setHeatmapOpacity(map: maplibregl.Map, opacity: number) {
  heatOpacity = opacity
  setImageOpacity(map, HEAT, opacity)
}

export function setGround(
  map: maplibregl.Map, canvas: HTMLCanvasElement, corners: [number, number][],
) {
  setImage(map, GROUND, canvas, corners, groundOpacity)
}

export const removeGround = (map: maplibregl.Map) => removeImage(map, GROUND)

export function setGroundOpacity(map: maplibregl.Map, opacity: number) {
  groundOpacity = opacity
  setImageOpacity(map, GROUND, opacity)
}

// Its own source: MapLibre advises against sharing one with the 3D terrain.
export function setHillshade(map: maplibregl.Map, dataset: string | null, shown: boolean) {
  const source = dataset && shown ? `hillshade-${dataset}` : null
  const present = map.getLayer('gh-hillshade')
  if (present && present.source !== source) {
    const old = present.source
    map.removeLayer('gh-hillshade')
    map.removeSource(old)
  }
  if (!source || map.getSource(source)) return
  map.addSource(source, {
    type: 'raster-dem',
    tiles: [terrainTileUrl(dataset!)],
    tileSize: 256,
    maxzoom: 15,
    encoding: 'mapbox',
  })
  map.addLayer(
    { id: 'gh-hillshade', type: 'hillshade', source, paint: { 'hillshade-exaggeration': 0.3 } },
    'roads-casing', // below the roads
  )
}
