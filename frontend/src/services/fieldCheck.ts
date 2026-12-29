/** One row for the table in docs/field-check.md. */

import { answerOf, answerText, pointSummary } from './answer'
import type { PointView } from './api'
import type { Goal } from './quality'
import type { View } from './skyline'

// One line per cell, or the table breaks.
const cell = (text: string) => text.replace(/\s+/g, ' ').replace(/\|/g, '\\|')

export function fieldCheckRow(
  result: PointView, view: View, goal: Goal,
  moment?: string, // when the sun or moon crosses the skyline, to compare on site
  visit: { type?: string; seen?: string } = {}, // of a favourite that was visited
): string {
  const { observer, meta } = result
  const summary = pointSummary(result, view)
  const [lng, lat] = observer
  const s = meta.settings
  const score = summary.score === null ? 'No score' : `Score ${Math.round(summary.score * 100)}%`
  const horizon =
    summary.worst_horizon_deg === null ? '' : `, horizon at most ${summary.worst_horizon_deg}°`
  const answer = [
    `${score}${horizon}, checked ${summary.checked_km} km, view distance ${summary.view_distance_km} km.`,
    answerText(answerOf(result, view, goal)),
    ...(moment ? [moment] : []),
    `Target ${view.target}°, check ${s.horizon_km} km, observer ${s.observer_height} m, ` +
      `trees ${s.tree_height} m, buildings ${s.building_height} m, ${s.dataset}.`,
    ...meta.warnings.map((w) => w.message),
  ].join(' ')
  // #, type, position, direction, seen, answer, match, explanation
  const columns = [
    '', visit.type ?? '', `${lat.toFixed(5)}, ${lng.toFixed(5)}`, `${view.azimuth}° (${view.fov}°)`,
    visit.seen ?? '', answer, '', '',
  ]
  return `| ${columns.map(cell).join(' | ')} |`
}
