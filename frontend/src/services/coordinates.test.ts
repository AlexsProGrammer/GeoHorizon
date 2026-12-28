import { describe, expect, it } from 'vitest'
import { parseCoordinates } from './coordinates'

const close = (text: string, lng: number, lat: number) => {
  const found = parseCoordinates(text)
  expect(found, text).not.toBeNull()
  expect(found![0]).toBeCloseTo(lng, 4)
  expect(found![1]).toBeCloseTo(lat, 4)
}

describe('typed coordinates', () => {
  it('reads decimal degrees, latitude first', () => {
    close('47.96, 12.59', 12.59, 47.96)
    close('  47.96 12.59 ', 12.59, 47.96)
    close('-33.9;-18.4', -18.4, -33.9)
  })

  it('reads degrees, minutes and seconds', () => {
    close(`47°57'36"N 12°35'24"E`, 12.59, 47.96)
    close('47° 57′ 36″ S, 12° 35′ 24″ W', -12.59, -47.96)
    close(`12°35'24"E 47°57'36"N`, 12.59, 47.96)
    close('47.96°N 12.59°E', 12.59, 47.96)
  })

  it('reads map links', () => {
    close('geo:47.96,12.59', 12.59, 47.96)
    close('geo:47.96,12.59?z=15', 12.59, 47.96)
    close('https://www.openstreetmap.org/#map=15/47.96/12.59', 12.59, 47.96)
    close('https://www.openstreetmap.org/?mlat=47.96&mlon=12.59#map=16/47.9/12.5', 12.59, 47.96)
  })

  it.each([
    '', 'Traunreut', '47.96', '91, 12', '47, 181', '47.96, 12.59, 3', `47°61'N 12°E`,
    '47°N 48°N', 'https://example.org/',
  ])('rejects %j', (text) => expect(parseCoordinates(text)).toBeNull())
})
