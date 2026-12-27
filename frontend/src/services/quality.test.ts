import { createExpression } from '@maplibre/maplibre-gl-style-spec'
import { describe, expect, it } from 'vitest'
import { QUALITY, SCORE_CATEGORY, colorByQuality, qualityOfScore, visibilityFilter } from './quality'

/** What MapLibre itself makes of an expression. */
function evaluate(expression: unknown, properties: Record<string, unknown>) {
  const parsed = createExpression(expression)
  if (parsed.result !== 'success') throw new Error(parsed.value[0].message)
  return parsed.value.evaluate({ zoom: 10 }, { type: 'Point', properties } as never)
}

const CASES = [
  [0, 'red'],
  [0.29, 'red'],
  [0.3, 'yellow'],
  [0.69, 'yellow'],
  [0.7, 'green'],
  [1, 'green'],
  [null, 'grey'],
] as const

describe('quality', () => {
  it.each(CASES)('a score of %s is %s, in code and on the map', (score, key) => {
    expect(qualityOfScore(score)).toBe(key)
    expect(evaluate(SCORE_CATEGORY, { score })).toBe(key)
    expect(String(evaluate(colorByQuality(SCORE_CATEGORY), { score }))).toBeTruthy()
  })

  it('does not rank low scores against each other', () => {
    for (let i = 1; i <= 10; i++) {
      expect(evaluate(SCORE_CATEGORY, { score: i / 100 })).toBe('red')
    }
  })

  it('treats a missing score as not enough data', () => {
    expect(evaluate(SCORE_CATEGORY, {})).toBe('grey')
  })

  it('hides the unchecked colours', () => {
    const filter = visibilityFilter(SCORE_CATEGORY, {
      green: true,
      yellow: false,
      red: false,
      grey: false,
    })
    const scores = [0.1, 0.5, 0.7, 0.9, null]
    expect(scores.filter((score) => evaluate(filter, { score }))).toEqual([0.7, 0.9])
  })

  it('has one colour per quality', () => {
    expect(new Set(Object.values(QUALITY).map((q) => q.color)).size).toBe(4)
  })
})
