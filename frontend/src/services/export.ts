/** GPX and GeoJSON files, created in the browser. */

import { answerOf, answerText, pointSummary } from './answer'
import type { AreaResult, PointView, ViewSummary } from './api'
import type { Goal } from './quality'
import type { View } from './skyline'
import { goalScore } from './spots'

export interface ExportSpot {
  name: string
  lng: number
  lat: number
  properties: ViewSummary
  answer?: string // of a single point, in words
}

export function areaSpots(result: AreaResult, ranked: number[]): ExportSpot[] {
  return ranked.map((index, rank) => {
    const { geometry, properties } = result.features[index]
    const [lng, lat] = geometry.coordinates
    return { name: `Spot ${rank + 1}`, lng, lat, properties }
  })
}

/** A point result as the cone shows it. */
export function pointSpot(result: PointView, view: View, goal: Goal): ExportSpot {
  const [lng, lat] = result.observer
  return {
    name: 'Viewpoint', lng, lat, properties: pointSummary(result, view),
    answer: answerText(answerOf(result, view, goal)),
  }
}

function description(p: ViewSummary, goal: Goal, radiusKm: number): string {
  const score = goalScore(p, goal, radiusKm)
  const rating =
    score === null
      ? 'Not enough data'
      : `${Math.round(score * 100)}% ${goal === 'sky' ? 'open' : 'of the landscape radius'}`
  return `${rating}, view distance ${p.view_distance_km.toFixed(1)} km`
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escapeXml = (text: string) => text.replace(/[&<>"]/g, (c) => ENTITIES[c])

export function toGpx(spots: ExportSpot[], goal: Goal, radiusKm: number): string {
  const waypoints = spots.map((spot) => {
    // The order of the elements is fixed by the GPX schema.
    const lines = [
      `  <wpt lat="${spot.lat.toFixed(6)}" lon="${spot.lng.toFixed(6)}">`,
      ...(spot.properties.ground_m === null ? [] : [`    <ele>${spot.properties.ground_m}</ele>`]),
      `    <name>${escapeXml(spot.name)}</name>`,
      `    <desc>${escapeXml(spot.answer ?? description(spot.properties, goal, radiusKm))}</desc>`,
      '  </wpt>',
    ]
    return lines.join('\n')
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="GeoHorizon" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata><name>GeoHorizon viewpoints</name></metadata>',
    ...waypoints,
    '</gpx>',
    '',
  ].join('\n')
}

export function toGeoJson(spots: ExportSpot[]): string {
  return JSON.stringify({
    type: 'FeatureCollection',
    features: spots.map((spot) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [spot.lng, spot.lat] },
      properties: {
        name: spot.name,
        ...(spot.answer && { answer: spot.answer }),
        ...spot.properties,
      },
    })),
  })
}

export function download(filename: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  // Some browsers read the blob only after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
