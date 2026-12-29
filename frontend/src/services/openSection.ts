/** The widest open part of a skyline, for "Best direction here". */

import { RAYS, statusOf, STEP_DEG, type View } from './skyline'

export interface Section {
  from: number // azimuth of the first open ray
  to: number // and of the last one, clockwise
  width: number
  middle: number
}

/** ``null`` when no direction is open. Of equal ones the first from north wins. */
export function widestOpenSection(
  angle: Int16Array, position: number, target: number,
): Section | null {
  const open = (ray: number) => {
    const status = statusOf(angle[position * RAYS + (ray % RAYS)], target)
    return status === 'open' || status === 'tight'
  }
  let blocked = 0
  while (blocked < RAYS && open(blocked)) blocked++
  if (blocked === RAYS) return { from: 0, to: 360 - STEP_DEG, width: 360, middle: 0 }

  // From a blocked ray on, so that a section across north stays whole.
  let best: { first: number; count: number } | null = null
  let first = 0
  let count = 0
  for (let ray = blocked + 1; ray <= blocked + RAYS; ray++) {
    if (open(ray)) {
      if (!count++) first = ray % RAYS
    } else if (count) {
      if (!best || count > best.count || (count === best.count && first < best.first)) {
        best = { first, count }
      }
      count = 0
    }
  }
  if (!best) return null
  const at = (offset: number) => ((best!.first + offset) * STEP_DEG) % 360
  return {
    from: at(0), to: at(best.count - 1), width: best.count * STEP_DEG,
    middle: at((best.count - 1) / 2),
  }
}

/** A cone whose rays are those of the section, within the widths of the slider. */
export function coneFor({ width, middle }: Section): Pick<View, 'azimuth' | 'fov'> {
  const fov = Math.floor((width - STEP_DEG) / 5) * 5
  return { azimuth: Math.round(middle) % 360, fov: Math.min(180, Math.max(10, fov)) }
}
