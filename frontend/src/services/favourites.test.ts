import { describe, expect, it } from 'vitest'
import { notYetCopied, seenText, type ServerFavourite } from './favourites'

const server = (name: string, view: string): ServerFavourite => ({
  id: 1, name, view, lng: 12.5, lat: 47.9, note: null, visited_on: null, seen: null,
  created_at: '2026-12-29T00:00:00Z',
})

describe('copying the favourites of this browser', () => {
  const local = [{ name: 'Home', view: 'm=point' }, { name: 'Hill', view: 'm=area' }]

  it('offers only what the server does not have, so that twice adds nothing', () => {
    expect(notYetCopied(local, [])).toEqual(local)
    expect(notYetCopied(local, [server('Home', 'm=point')])).toEqual([local[1]])
    expect(notYetCopied(local, [server('Home', 'm=point'), server('Hill', 'm=area')])).toEqual([])
  })

  it('keeps a place with the same name and another view', () => {
    expect(notYetCopied(local, [server('Home', 'm=point&az=90')])).toEqual(local)
  })
})

describe('what was really seen', () => {
  it('is one line with the day and the note', () => {
    expect(seenText({ ...server('a', ''), seen: 'partly', visited_on: '2026-12-20', note: 'trees' }))
      .toBe('partly (2026-12-20): trees')
    expect(seenText({ ...server('a', ''), note: 'windy' })).toBe('windy')
    expect(seenText(server('a', ''))).toBe('')
  })
})
