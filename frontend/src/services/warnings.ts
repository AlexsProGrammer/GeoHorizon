/** What a warning of the server means for the user. */

import type { Warning } from './api'

const DIRECTIONS = [
  'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west',
]

export const OBSTACLE_WARNINGS = ['NO_OBSTACLE_DATA', 'PARTIAL_OBSTACLE_DATA']

export function warningText({ code, message, params }: Warning): string {
  if (code === 'PARTLY_WITHOUT_OBSTACLES') {
    return `${message} Elsewhere trees are not considered. Import a larger .pbf file.`
  }
  if (code === 'NO_FAR_TERRAIN') {
    return `${message} Distant mountains may be missed. Add far terrain.`
  }
  if (code === 'SURFACE_HEIGHTS_SUSPECT') {
    return `${message} Check it, or delete it here.`
  }
  if (code === 'NO_OBSTACLE_DATA') return `${message} Trees are not considered.`
  const km = params?.min_checked_km
  if (code !== 'HORIZON_DATA_LIMITED' || typeof km !== 'number') return message
  const azimuth = params?.azimuth
  const towards = typeof azimuth === 'number'
    ? ` towards the ${DIRECTIONS[Math.round(azimuth / 45) % 8]}`
    : ''
  // Rounded down, so that it never claims more than was checked.
  const distance = km >= 1 ? Math.floor(km) : km.toFixed(1)
  return `Checked only ${distance} km${towards}. Mountains farther away may block the view. ` +
    'Add far terrain.'
}
