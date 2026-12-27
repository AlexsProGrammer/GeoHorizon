/** The lines of the tooltip for a result dot or arc. */

import type { DotProperties, HorizonEntry, ViewSummary } from './api'

const degrees = (value: number | null | undefined) =>
  typeof value === 'number' ? `${value.toFixed(1)}°` : '–'
const bearing = (value: number) => `${Math.round(value) % 360}°`
const metres = (value: number) =>
  value < 1000 ? `${Math.round(value)} m` : `${(value / 1000).toFixed(1)} km`

export function areaDotLines(p: Partial<ViewSummary>): string[] {
  const worst =
    typeof p.worst_azimuth === 'number'
      ? `${degrees(p.worst_horizon_deg)} towards ${bearing(p.worst_azimuth)}`
      : '–'
  return [
    typeof p.score === 'number' ? `Score: ${Math.round(p.score * 100)}% open` : 'Not enough data',
    `Horizon: average ${degrees(p.mean_horizon_deg)}`,
    `Highest: ${worst}`,
    `View distance: ${(p.view_distance_km ?? 0).toFixed(1)} km`,
    ...(typeof p.largest_blocked_deg === 'number'
      ? [`Widest obstacle: ${Math.round(p.largest_blocked_deg)}°`]
      : []),
    ...(typeof p.path_distance_m === 'number' ? [`Path: ${metres(p.path_distance_m)}`] : []),
    ...(typeof p.ground_m === 'number' ? [`Ground: ${Math.round(p.ground_m)} m`] : []),
    `Data checked: ${(p.checked_km ?? 0).toFixed(1)} km`,
  ]
}

const DOT_LABELS = { clear: 'Visible', grazing: 'Barely visible', blocked: 'Hidden' }

export function pointDotLines(p: DotProperties): string[] {
  return [
    DOT_LABELS[p.state],
    `Distance: ${metres(p.distance_m)}`,
    `Direction: ${bearing(p.azimuth)}`,
  ]
}

const ARC_LABELS = {
  open: 'Open',
  tight: 'Tight: just below the target altitude',
  blocked: 'Blocked',
  unknown: 'Unknown: elevation data ends early',
}

export function arcLines(entry: HorizonEntry): string[] {
  return [
    `Direction: ${bearing(entry.azimuth)}`,
    `Horizon: ${degrees(entry.angle_deg)}`,
    entry.angle_deg === null
      ? 'No elevation data'
      : `Highest point at ${entry.blocker_km.toFixed(2)} km`,
    ARC_LABELS[entry.status],
  ]
}
