/** Where the phone is and where it points. Browsers only tell over HTTPS or localhost. */

export function phoneFeatures(at: {
  isSecureContext: boolean
  coarse: boolean // a finger, so a phone or tablet
  geolocation: boolean
  orientation: boolean
}) {
  return {
    location: at.isSecureContext && at.geolocation,
    compass: at.isSecureContext && at.orientation && at.coarse,
  }
}

export const currentPhoneFeatures = () =>
  phoneFeatures({
    isSecureContext: window.isSecureContext,
    coarse: window.matchMedia('(pointer: coarse)').matches,
    geolocation: 'geolocation' in navigator,
    orientation: 'DeviceOrientationEvent' in window,
  })

export interface Reading {
  alpha: number | null
  beta: number | null
  gamma: number | null
  absolute: boolean // measured against north
  webkitCompassHeading?: number // iOS
  webkitCompassAccuracy?: number
}

/** iOS reports the error in degrees, negative when it does not know. */
const MAX_ERROR_DEG = 25
const UPRIGHT_DEG = 45
const normalise = (degrees: number) => ((degrees % 360) + 360) % 360
const radians = (degrees: number) => (degrees * Math.PI) / 180

/**
 * The magnetic direction the phone points to: its top edge when it lies flat, and
 * what its back faces when it is held up. ``screenAngle`` is how far the screen is
 * turned from portrait. ``null`` when the reading says nothing about north.
 */
export function headingOf(reading: Reading, screenAngle: number) {
  const { alpha, beta, gamma, webkitCompassHeading: ios, webkitCompassAccuracy: error } = reading
  if (ios !== undefined) {
    return {
      magnetic: normalise(ios + screenAngle),
      reliable: error === undefined || (error >= 0 && error <= MAX_ERROR_DEG),
    }
  }
  if (!reading.absolute || alpha === null || beta === null || gamma === null) return null
  let magnetic = 360 - alpha + screenAngle
  if (Math.abs(beta) > UPRIGHT_DEG || Math.abs(gamma) > UPRIGHT_DEG) {
    // The direction of the back of the phone, as in the W3C specification.
    const [z, x, y] = [radians(alpha), radians(beta), radians(gamma)]
    const east = -Math.cos(z) * Math.sin(y) - Math.sin(z) * Math.sin(x) * Math.cos(y)
    const north = -Math.sin(z) * Math.sin(y) + Math.cos(z) * Math.sin(x) * Math.cos(y)
    magnetic = (Math.atan2(east, north) * 180) / Math.PI
  }
  return { magnetic: normalise(magnetic), reliable: true }
}

/** Follow new readings calmly, the short way around north. */
export function smoothHeading(previous: number | null, next: number): number {
  if (previous === null) return next
  return normalise(previous + 0.25 * (normalise(next - previous + 180) - 180))
}

export const toTrueNorth = (magnetic: number, declinationEast: number) =>
  normalise(magnetic + declinationEast)
