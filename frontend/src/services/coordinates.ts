/** Coordinates as typed or pasted into the search box. */

const NUMBER = String.raw`-?\d+(?:\.\d+)?`
const DECIMAL = new RegExp(`^(${NUMBER})(?:\\s*[,;]\\s*|\\s+)(${NUMBER})$`)
const GEO = new RegExp(`^geo:(${NUMBER}),(${NUMBER})`, 'i')
const MARKER = new RegExp(`[?&]mlat=(${NUMBER})&mlon=(${NUMBER})`)
const HASH = new RegExp(`#map=\\d+(?:\\.\\d+)?/(${NUMBER})/(${NUMBER})`)
// Degrees, with optional minutes and seconds, and the hemisphere.
const DMS = String.raw`(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?` +
  String.raw`(?:(\d+(?:\.\d+)?)\s*["″]\s*)?([NSEW])`
const DMS_PAIR = new RegExp(`^${DMS}(?:\\s*[,;]\\s*|\\s*)${DMS}$`, 'i')

function position(lat: number, lng: number): [number, number] | null {
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lng, lat] : null
}

function angle(degrees: string, minutes = '0', seconds = '0', side: string): number | null {
  if (Number(minutes) >= 60 || Number(seconds) >= 60) return null
  const value = Number(degrees) + Number(minutes) / 60 + Number(seconds) / 3600
  return /[SW]/i.test(side) ? -value : value
}

/** ``[lng, lat]``, or ``null`` when the text is not a position. */
export function parseCoordinates(text: string): [number, number] | null {
  const input = text.trim()

  // A marker names a place; ``#map=`` only the middle of the view.
  const pair = GEO.exec(input) ?? MARKER.exec(input) ?? HASH.exec(input) ?? DECIMAL.exec(input)
  if (pair) return position(Number(pair[1]), Number(pair[2]))

  const dms = DMS_PAIR.exec(input)
  if (!dms) return null
  const first = angle(dms[1], dms[2], dms[3], dms[4])
  const second = angle(dms[5], dms[6], dms[7], dms[8])
  if (first === null || second === null) return null
  const firstIsLat = /[NS]/i.test(dms[4])
  if (firstIsLat === /[NS]/i.test(dms[8])) return null // two latitudes or two longitudes
  return firstIsLat ? position(first, second) : position(second, first)
}
