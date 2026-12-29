/** One row for the table in docs/field-check.md. */

import type { PointView } from './api'

const cell = (text: string) => text.replace(/\|/g, '\\|')

export function fieldCheckRow({ observer, summary, meta }: PointView): string {
  const [lng, lat] = observer
  const s = meta.settings
  const score = summary.score === null ? 'No score' : `Score ${Math.round(summary.score * 100)}%`
  const horizon =
    summary.worst_horizon_deg === null ? '' : `, horizon at most ${summary.worst_horizon_deg}°`
  const answer = [
    `${score}${horizon}, checked ${summary.checked_km} km, view distance ${summary.view_distance_km} km.`,
    `Target ${s.target_altitude_deg}°, check ${s.horizon_km} km, observer ${s.observer_height} m, ` +
      `trees ${s.tree_height} m, buildings ${s.building_height} m, ${s.dataset}.`,
    ...meta.warnings.map((w) => w.message),
  ].join(' ')
  // #, type, position, direction, seen, answer, match, explanation
  const columns = [
    '', '', `${lat.toFixed(5)}, ${lng.toFixed(5)}`, `${s.azimuth}° (${s.fov}°)`, '', answer, '', '',
  ]
  return `| ${columns.map(cell).join(' | ')} |`
}
