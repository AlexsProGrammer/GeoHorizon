/**
 * The sky of the chosen goal at the chosen place: what the sidebar, the chart and the
 * map show. The astronomy is loaded the first time a goal needs it.
 */

import { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { goalBody } from '../services/aim'
import { liveHorizon } from '../services/answer'
import type { PointView } from '../services/api'
import { polygonCentre } from '../services/geometry'
import type * as SkyModule from '../services/sky'
import { currentRun, useMapStore } from '../store/useMapStore'

type Sky = typeof SkyModule
let loaded: Sky | null = null

function useSkyModule(needed: boolean): Sky | null {
  const [sky, setSky] = useState(loaded)
  useEffect(() => {
    if (!needed || sky) return
    let gone = false
    import('../services/sky')
      .then((module) => {
        loaded = module
        if (!gone) setSky(module)
      })
      .catch(() => useMapStore.getState().showNotice(
        'The sun and moon positions could not be loaded. Reload the page.'))
    return () => void (gone = true)
  }, [needed, sky])
  return needed ? sky : null
}

/** The position, or the middle of the area: across 40 km the directions barely differ. */
function useSkyPlace() {
  const { mode, observer, polygon, result } = useMapStore(
    useShallow((s) => ({
      mode: s.searchMode, observer: s.observer, polygon: s.searchPolygon,
      result: currentRun(s).result,
    })),
  )
  return useMemo(() => {
    if (mode === 'area') {
      if (!polygon) return null
      const middle = polygonCentre(
        polygon.geometry.coordinates[0].slice(0, -1) as [number, number][])
      if (!middle) return null
      const [lng, lat] = middle
      return { place: { lat, lng, elevation: 0 }, result: null }
    }
    if (!observer) return null
    const [lng, lat] = observer
    // Only a result of this very position has its skyline.
    const own = result?.type === 'PointView' && result.observer[0] === lng &&
      result.observer[1] === lat ? result : null
    return { place: { lat, lng, elevation: own?.eye_m ?? 0 }, result: own }
  }, [mode, observer, polygon, result])
}

/** Where the goal is, without looking at the skyline. */
export function useSkyAim() {
  const { goal, planet, date, time } = useMapStore(
    useShallow((s) => ({ goal: s.skyGoal, planet: s.skyBody, date: s.skyDate, time: s.skyTime })),
  )
  const sky = useSkyModule(goal !== null)
  const at = useSkyPlace()
  const aim = useMemo(
    () => (sky && goal && at ? sky.skyAim(goal, planet, at.place, date, time) : null),
    [sky, goal, planet, date, time, at],
  )
  const what = goal ? goalBody(goal, planet) : null
  return { sky, goal, what, at, aim, date }
}

/**
 * Turns the cone to the goal, until it is turned by hand. A component of its own, so
 * that only it renders again when the date or the place changes.
 */
export function FollowSky() {
  const { aim } = useSkyAim()
  const turned = useMapStore((s) => s.skyTurned)
  useEffect(() => {
    if (turned || !aim || aim.azimuth === null) return
    // Past ``set``, which would count it as turned by hand.
    useMapStore.setState({
      azimuth: aim.azimuth,
      ...(aim.target !== undefined && { targetAltitudeDeg: aim.target }),
    })
  }, [turned, aim?.azimuth, aim?.target])
  return null
}

const HOUR = 3_600_000

/** The path, when the skyline hides the object, and the moment that is looked at. */
export function useSkyView() {
  const { sky, what, at, aim, date } = useSkyAim()
  const picked = useMapStore((s) => s.skyAt)
  const target = useMapStore((s) => s.targetAltitudeDeg)
  const result: PointView | null = at?.result ?? null

  const horizon = result ? liveHorizon(result, target) : null
  const view = useMemo(() => {
    const moment = aim?.moment
    if (!sky || !what || !at || !moment) return null
    const { body, kind } = what
    const { place } = at
    if (body === 'Sun' || body === 'Moon') {
      const path = sky.windowPath(body, place, kind, moment)
      const crossing = horizon && sky.skylineCrossing(path, horizon, kind)
      // Around the official time, and as far as the crossing.
      const times = [moment.getTime(), crossing?.time.getTime() ?? moment.getTime()]
      return {
        body, kind, official: moment, moment, path, crossing,
        from: Math.min(...times) - (kind === 'set' ? 3 : 1) * HOUR,
        to: Math.max(...times) + (kind === 'set' ? 1 : 3) * HOUR,
      }
    }
    // A planet: what happens after the chosen time.
    if (aim.azimuth === null) return null
    const set = sky.nextEvent(body, 'set', place, moment)
    const ahead = sky.path(
      body, place, moment, new Date((set?.getTime() ?? moment.getTime() + 12 * HOUR) + HOUR), 1)
    const next = horizon ? sky.nextCrossing(ahead, horizon) : null
    const [from, to] = [moment.getTime() - 6 * HOUR, moment.getTime() + 6 * HOUR]
    return {
      body, kind: next?.kind ?? kind, official: null, moment, from, to,
      crossing: next?.crossing ?? null,
      path: sky.path(body, place, new Date(from), new Date(to), 1),
    }
  }, [sky, what?.body, what?.kind, at, aim, horizon])

  // The sun and moon start where they cross the skyline, a planet at the chosen time.
  const crossed = view?.official ? view.crossing?.time.getTime() : undefined
  const shownAt = view && (picked ?? crossed ?? view.moment.getTime())
  const disc = useMemo(
    () => (sky && view && at && shownAt !== null
      ? sky.position(view.body, at.place, new Date(shownAt))
      : null),
    [sky, view, at, shownAt],
  )
  return { sky, view, disc, shownAt, at, horizon, date }
}
