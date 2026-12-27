/** Map sources, their styles, and the functions that fill them. */

import maplibregl from 'maplibre-gl'
import type { Feature, FeatureCollection, Geometry, MultiPolygon, Polygon } from 'geojson'
import { terrainTileUrl, type AnalysisResult } from '../../services/api'
import {
  buildConePolygon,
  buildHorizonArcs,
  buildPolygonFeature,
  polygonCentre,
} from '../../services/geometry'
import {
  ARC_CATEGORY,
  DOT_CATEGORY,
  SCORE_CATEGORY,
  byQuality,
  colorByQuality,
  visibilityFilter,
  type QualityVisibility,
} from '../../services/quality'

export const LAYERS = { areaDots: 'gh-result', pointDots: 'gh-los', arcs: 'gh-horizon-arc' }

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

function addShape(map: maplibregl.Map, id: string, color: string, opacity: number) {
  map.addSource(id, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: `${id}-fill`, type: 'fill', source: id,
    paint: { 'fill-color': color, 'fill-opacity': opacity },
  })
  map.addLayer({
    id: `${id}-line`, type: 'line', source: id,
    paint: { 'line-color': color, 'line-width': 2 },
  })
}

export function addOverlays(map: maplibregl.Map) {
  map.addSource('gh-coverage', { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: 'gh-coverage', type: 'line', source: 'gh-coverage',
    paint: { 'line-color': '#52525b', 'line-width': 2, 'line-dasharray': [3, 2] },
  })
  addShape(map, 'gh-cone', '#1e78ff', 0.18)
  addShape(map, 'gh-search', '#10b981', 0.14)
  addShape(map, 'gh-draft', '#f97316', 0.22)

  map.addSource(LAYERS.pointDots, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: LAYERS.pointDots, type: 'circle', source: LAYERS.pointDots,
    paint: dotPaint(DOT_CATEGORY, 4, 11, 15),
  })
  map.addSource(LAYERS.arcs, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: LAYERS.arcs, type: 'line', source: LAYERS.arcs,
    paint: {
      'line-color': colorByQuality(ARC_CATEGORY),
      'line-width': byQuality(ARC_CATEGORY, { green: 5, yellow: 5, red: 8, grey: 5 }),
    },
  })
  map.addSource(LAYERS.areaDots, { type: 'geojson', data: EMPTY })
  map.addLayer({
    id: LAYERS.areaDots, type: 'circle', source: LAYERS.areaDots,
    paint: dotPaint(SCORE_CATEGORY, 6, 10, 14),
  })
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
) {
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

export function setResult(map: maplibregl.Map, result: AnalysisResult | null) {
  const point = result?.type === 'PointView' ? result : null
  setData(map, LAYERS.areaDots, result?.type === 'FeatureCollection' ? result : null)
  setData(map, LAYERS.pointDots, point && point.samples)
  setData(
    map,
    LAYERS.arcs,
    point &&
      buildHorizonArcs(
        point.observer[0],
        point.observer[1],
        point.meta.settings.radius_km,
        point.horizon,
      ),
  )
}

export function setResultStyle(map: maplibregl.Map, visibility: QualityVisibility, outdated: boolean) {
  map.setFilter(LAYERS.areaDots, visibilityFilter(SCORE_CATEGORY, visibility))
  map.setFilter(LAYERS.pointDots, visibilityFilter(DOT_CATEGORY, visibility))
  map.setFilter(LAYERS.arcs, visibilityFilter(ARC_CATEGORY, visibility))

  const opacity = outdated ? OUTDATED_OPACITY : 1
  for (const id of [LAYERS.areaDots, LAYERS.pointDots]) {
    map.setPaintProperty(id, 'circle-opacity', opacity)
    map.setPaintProperty(id, 'circle-stroke-opacity', opacity)
  }
  map.setPaintProperty(LAYERS.arcs, 'line-opacity', opacity)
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
