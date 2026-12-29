/** Night mode, remembered in this browser. */

export const NIGHT_MODES = ['off', 'dark', 'red'] as const
export type NightMode = (typeof NIGHT_MODES)[number]

const KEY = 'geohorizon.night'

export function loadNight(): NightMode {
  try {
    const saved = localStorage.getItem(KEY) as NightMode
    return NIGHT_MODES.includes(saved) ? saved : 'off'
  } catch {
    return 'off' // no storage, or not allowed to use it
  }
}

export function saveNight(mode: NightMode) {
  try {
    localStorage.setItem(KEY, mode)
  } catch {
    // Then it only lasts until the page is closed.
  }
}
