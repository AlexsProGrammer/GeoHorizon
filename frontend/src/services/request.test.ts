import { describe, expect, it } from 'vitest'
import { areaRays, expectedSeconds, formatDuration, remainingSeconds } from './request'

describe('expected time of an area search', () => {
  it.each([[5, 11], [90, 181], [91, 92], [180, 181], [181, 92], [360, 180]])(
    'a %s° view needs %s rays per position, as on the server',
    (fov, rays) => expect(areaRays(fov)).toBe(rays),
  )

  it('adds the time to load the terrain', () => {
    expect(expectedSeconds(1000, 360, 36_000)).toBe(10)
  })

  it('is unknown before the first search', () => {
    expect(expectedSeconds(1000, 360, null)).toBeNull()
    expect(expectedSeconds(1000, 360, undefined)).toBeNull()
  })

  it.each([[3, '5 s'], [12, '10 s'], [58, '1 min'], [85, '85 s'], [250, '4 min']])(
    'writes %s s as %s',
    (seconds, text) => expect(formatDuration(seconds)).toBe(text),
  )
})

describe('remaining time', () => {
  const since = { progress: 20, at: 1000 }

  it('waits until a tenth of the positions is done', () => {
    expect(remainingSeconds(since, 27, 8000)).toBeNull()
  })

  it('goes on at the speed so far', () => {
    // 15 of 75 steps took 10 s.
    expect(remainingSeconds(since, 35, 11_000)).toBe(40)
  })

  it('is unknown without progress since the start', () => {
    expect(remainingSeconds({ progress: 50, at: 1000 }, 50, 9000)).toBeNull()
  })
})
