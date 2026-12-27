/** The only place with colours and score thresholds. */

import type { ExpressionSpecification, FilterSpecification } from 'maplibre-gl'
import type { AzimuthStatus, DotState } from './api'

export const QUALITY = {
  green: { min: 0.7, color: '#22c55e', label: 'Open (70–100%)' },
  yellow: { min: 0.3, color: '#eab308', label: 'Partly open (30–70%)' },
  red: { min: 0, color: '#ef4444', label: 'Mostly blocked (0–30%)' },
  grey: { min: null, color: '#9ca3af', label: 'Not enough data' },
} as const

export type QualityKey = keyof typeof QUALITY
export type QualityVisibility = Record<QualityKey, boolean>

export const QUALITY_KEYS = Object.keys(QUALITY) as QualityKey[]

export const DOT_QUALITY: Record<DotState, QualityKey> = {
  clear: 'green',
  grazing: 'yellow',
  blocked: 'red',
}

export const ARC_QUALITY: Record<AzimuthStatus, QualityKey> = {
  open: 'green',
  tight: 'yellow',
  blocked: 'red',
  unknown: 'grey',
}

export function qualityOfScore(score: number | null | undefined): QualityKey {
  if (typeof score !== 'number') return 'grey'
  if (score >= QUALITY.green.min) return 'green'
  if (score >= QUALITY.yellow.min) return 'yellow'
  return 'red'
}

// ---- MapLibre expressions --------------------------------------------------

/** Quality of an area dot, from its ``score`` property. */
// "typeof" is missing in the library's expression types.
export const SCORE_CATEGORY = [
  'case',
  ['==', ['typeof', ['get', 'score']], 'number'],
  ['step', ['get', 'score'], 'red', QUALITY.yellow.min, 'yellow', QUALITY.green.min, 'green'],
  'grey',
] as unknown as ExpressionSpecification

function lookup(property: string, table: Record<string, QualityKey>): ExpressionSpecification {
  return [
    'match',
    ['get', property],
    ...Object.entries(table).flat(),
    'grey',
  ] as unknown as ExpressionSpecification
}

export const DOT_CATEGORY = lookup('state', DOT_QUALITY)
export const ARC_CATEGORY = lookup('status', ARC_QUALITY)

/** A value per quality, for paint properties. */
export function byQuality<T extends string | number>(
  category: ExpressionSpecification,
  values: Record<QualityKey, T>,
): ExpressionSpecification {
  return [
    'match',
    category,
    ...QUALITY_KEYS.filter((key) => key !== 'grey').flatMap((key) => [key, values[key]]),
    values.grey,
  ] as unknown as ExpressionSpecification
}

export const colorByQuality = (category: ExpressionSpecification) =>
  byQuality(category, {
    green: QUALITY.green.color,
    yellow: QUALITY.yellow.color,
    red: QUALITY.red.color,
    grey: QUALITY.grey.color,
  })

export function visibilityFilter(
  category: ExpressionSpecification,
  visibility: QualityVisibility,
): FilterSpecification {
  const shown = QUALITY_KEYS.filter((key) => visibility[key])
  return ['in', category, ['literal', shown]]
}
