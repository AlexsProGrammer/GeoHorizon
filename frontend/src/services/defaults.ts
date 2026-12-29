/** The values the app starts with. */

import type { Settings } from './request'

export interface DefaultSettings extends Settings {
  terrainExaggeration: number
  hillShading: boolean
}

export const DEFAULT_SETTINGS: DefaultSettings = {
  radiusKm: 10,
  azimuth: 270,
  fov: 40,
  panoramicMode: false,
  targetAltitudeDeg: 2,
  horizonKm: 100,
  observerHeight: 1.8,
  treeHeight: 25,
  buildingHeight: 15,
  displaySpacingM: 50,
  gridStepM: 50,
  skipBuildingsWater: true,
  skipDenseForest: false,
  maxPathDistanceM: null,
  terrainExaggeration: 1,
  hillShading: true,
}

/** The settings under "Advanced". */
const ADVANCED = [
  'horizonKm', 'radiusKm', 'gridStepM', 'displaySpacingM', 'skipBuildingsWater',
  'skipDenseForest', 'maxPathDistanceM', 'treeHeight', 'buildingHeight', 'observerHeight',
  'terrainExaggeration', 'hillShading',
] as const

export const advancedChanged = (settings: DefaultSettings) =>
  ADVANCED.some((key) => settings[key] !== DEFAULT_SETTINGS[key])

export const advancedDefaults = () =>
  Object.fromEntries(
    ADVANCED.map((key) => [key, DEFAULT_SETTINGS[key]]),
  ) as Partial<DefaultSettings>
