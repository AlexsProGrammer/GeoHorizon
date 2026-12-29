/** What each sky goal sets. The direction comes from the date, never from here. */

import type { SkyGoal } from './aim'
import type { Settings } from './request'

export interface SkyGoalPreset {
  key: SkyGoal
  label: string
  settings: Partial<Settings>
}

const AT_THE_HORIZON = { panoramicMode: false, fov: 20, targetAltitudeDeg: 0.5 }

export const SKY_GOALS: SkyGoalPreset[] = [
  { key: 'sunset', label: 'Sunset', settings: AT_THE_HORIZON },
  { key: 'sunrise', label: 'Sunrise', settings: AT_THE_HORIZON },
  { key: 'moonrise', label: 'Moonrise', settings: AT_THE_HORIZON },
  { key: 'moonset', label: 'Moonset', settings: AT_THE_HORIZON },
  // Free above follows the height of the planet.
  { key: 'planet', label: 'Planet', settings: { panoramicMode: false, fov: 20 } },
  { key: 'stars', label: 'Stars', settings: { panoramicMode: true, targetAltitudeDeg: 10 } },
]
