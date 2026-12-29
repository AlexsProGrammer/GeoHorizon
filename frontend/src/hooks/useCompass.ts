/** Turns the view to where the phone points, while it is switched on. */

import { useEffect, useState } from 'react'
import { declinationAt } from '../services/declination'
import { headingOf, smoothHeading, toTrueNorth, type Reading } from '../services/phone'
import { useMapStore } from '../store/useMapStore'

const NO_READING_MS = 3000
const UPDATE_MS = 150

type Orientation = DeviceOrientationEvent & {
  webkitCompassHeading?: number
  webkitCompassAccuracy?: number
}

/** Where the compass is used, for the difference between the two norths. */
function place(): [number, number] | null {
  const { observer, datasets, dataset } = useMapStore.getState()
  if (observer) return observer
  const bounds = datasets.find((d) => d.filename === dataset)?.bounds
  return bounds ? [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2] : null
}

export function useCompass() {
  const [active, setActive] = useState(false)
  const [heading, setHeading] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  async function toggle() {
    if (active) return setActive(false)
    setProblem(null)
    setHeading(null)
    // iOS only asks on a tap.
    const { requestPermission } = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<string>
    }
    if (requestPermission) {
      const answer = await requestPermission().catch(() => 'denied')
      if (answer !== 'granted') return setProblem('The compass was not allowed.')
    }
    setActive(true)
  }

  useEffect(() => {
    if (!active) return
    let east: number | null = null
    let smoothed: number | null = null
    let updated = 0
    let gone = false
    const at = place()
    const noModel = () => {
      east = 0
      setProblem('Magnetic north is used: it can be a few degrees off true north.')
    }
    if (at) declinationAt(at[1], at[0]).then((value) => !gone && (east = value), () => !gone && noModel())
    else noModel()

    const silent = setTimeout(
      () => setProblem('This phone reports no compass direction.'), NO_READING_MS)
    const read = (event: Event) => {
      const e = event as Orientation
      const reading: Reading = {
        alpha: e.alpha, beta: e.beta, gamma: e.gamma,
        absolute: e.type === 'deviceorientationabsolute' || e.absolute,
        webkitCompassHeading: e.webkitCompassHeading,
        webkitCompassAccuracy: e.webkitCompassAccuracy,
      }
      const found = headingOf(reading, screen.orientation?.angle ?? 0)
      if (!found) return
      clearTimeout(silent)
      if (east === null) return
      smoothed = smoothHeading(smoothed, toTrueNorth(found.magnetic, east))
      if (Date.now() - updated < UPDATE_MS) return
      updated = Date.now()
      const azimuth = Math.round(smoothed) % 360
      setHeading(azimuth)
      setProblem(found.reliable
        ? east === 0 ? 'Magnetic north is used.' : null
        : 'The compass is not reliable. Move the phone in a figure of eight, away from metal.')
      useMapStore.getState().set({ azimuth, panoramicMode: false })
    }
    window.addEventListener('deviceorientationabsolute', read)
    window.addEventListener('deviceorientation', read)
    return () => {
      gone = true
      clearTimeout(silent)
      window.removeEventListener('deviceorientationabsolute', read)
      window.removeEventListener('deviceorientation', read)
    }
  }, [active])

  return { active, heading, problem, toggle }
}
