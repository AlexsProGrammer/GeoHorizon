/** Common targets. They never change the direction of view. */

import type { Goal } from './quality'
import type { Settings } from './request'

export interface Preset {
  label: string
  settings: Partial<Settings & { goal: Goal }>
}

export const PRESETS: Preset[] = [
  {
    label: 'Sunset / sunrise',
    settings: { panoramicMode: false, fov: 40, targetAltitudeDeg: 1, goal: 'sky' },
  },
  {
    label: 'Low planet',
    settings: { panoramicMode: false, fov: 30, targetAltitudeDeg: 5, goal: 'sky' },
  },
  { label: 'Stargazing', settings: { panoramicMode: true, targetAltitudeDeg: 10, goal: 'sky' } },
  { label: 'Far view', settings: { goal: 'far' } },
]
