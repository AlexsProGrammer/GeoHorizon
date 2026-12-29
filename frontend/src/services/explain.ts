/** One sentence on why hardly any position of an area is open. */

import type { AreaResult } from './api'
import { QUALITY } from './quality'
import { rate, RAYS, statusOf, viewRays, type Layers, type View } from './skyline'

const FEW_GREEN = 0.1
const TARGETS = [3, 5, 7, 10, 15, 20, 30, 45]
const KINDS: Record<number, string> = { 1: 'hills', 2: 'forest', 3: 'buildings' }

function medianDistance(histogram: Uint32Array, count: number): string {
  let seen = 0
  let units = 0
  while (seen * 2 < count) seen += histogram[units++]
  const metres = (units - 1) * 10
  if (metres >= 1000) return `${(metres / 1000).toFixed(1)} km`
  return `${metres < 100 ? Math.max(10, metres) : Math.round(metres / 50) * 50} m`
}

const greenShare = (result: AreaResult) => {
  const withData = result.features.filter((f) => f.properties.ground_m !== null)
  const green = withData.filter((f) => (f.properties.score ?? 0) >= QUALITY.green.min)
  return withData.length ? green.length / withData.length : 0
}

/** Whether there is something to explain. */
export const hasFewGreen = (result: AreaResult) =>
  result.features.some((f) => f.properties.ground_m !== null) && greenShare(result) < FEW_GREEN

/**
 * ``result`` is the one for ``view``. ``null`` when a tenth is green, when
 * nothing is blocked, or while the layers are missing.
 */
export function explainBadResult(result: AreaResult, layers: Layers, view: View): string | null {
  const { angle, kind, blocker } = layers
  if (!angle || !kind || !blocker || !hasFewGreen(result)) return null
  const withData = result.features.flatMap((f, i) => (f.properties.ground_m === null ? [] : [i]))
  const share = (test: (i: number) => boolean) => withData.filter(test).length / withData.length
  const green = greenShare(result)

  // Positions that could not be green, however the unknown directions look.
  const tooBlocked = rate(angle, result.features.length, view)
  const blocked = withData.filter((i) => tooBlocked.max[i] < QUALITY.green.min)
  if (!blocked.length) return null
  const rays = viewRays(view)
  const histograms: Record<number, Uint32Array> = {}
  const counts: Record<number, number> = {}
  for (const i of blocked) {
    for (const ray of rays) {
      const at = i * RAYS + ray
      const what = kind[at]
      if (!(what in KINDS) || statusOf(angle[at], view.target) !== 'blocked') continue
      histograms[what] ??= new Uint32Array(65_536)
      histograms[what][blocker[at]]++
      counts[what] = (counts[what] ?? 0) + 1
    }
  }
  const main = Object.keys(counts).map(Number).sort((a, b) => counts[b] - counts[a])[0]
  const by = main
    ? `, mostly by ${KINDS[main]} about ${medianDistance(histograms[main], counts[main])} away`
    : ''

  // Only a height that really gives more green.
  let suggested: number | null = null
  let most = green
  for (const target of TARGETS.filter((t) => t > view.target)) {
    const { score } = rate(angle, result.features.length, { ...view, target })
    const then = share((i) => score[i] >= QUALITY.green.min)
    if (then > most) [suggested, most] = [target, then]
    if (most >= FEW_GREEN) break
  }
  const advice = suggested === null
    ? 'Try a larger area.'
    : `Try “Free above” ${suggested}°, or a larger area.`
  const percent = Math.round((blocked.length / withData.length) * 100)
  return `${percent}% of the positions are blocked${by}. ${advice}`
}
