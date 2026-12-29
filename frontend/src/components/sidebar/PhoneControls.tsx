/** Outdoors: where am I, and which way does the phone point. Only over HTTPS. */

import { useState } from 'react'
import { LocateFixed } from 'lucide-react'
import { useCompass } from '../../hooks/useCompass'
import { currentPhoneFeatures } from '../../services/phone'
import { useMapStore } from '../../store/useMapStore'
import { buttonClass } from '../ResultsPanel'

function CheckWhereIAm() {
  const [waiting, setWaiting] = useState(false)

  function check() {
    setWaiting(true)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setWaiting(false)
        const state = useMapStore.getState()
        state.setSearchMode('point')
        if (!state.placeObserver(coords.longitude, coords.latitude)) return
        state.focusOn([coords.longitude, coords.latitude])
        state.showNotice(`Your position, to about ${Math.round(coords.accuracy)} m.`)
        void useMapStore.getState().calculate()
      },
      (error) => {
        setWaiting(false)
        useMapStore.getState().showNotice(`Your position is not available: ${error.message}`)
      },
      { enableHighAccuracy: true, timeout: 20_000 },
    )
  }

  return (
    <button onClick={check} disabled={waiting}
      className={`${buttonClass} flex items-center justify-center gap-1.5 disabled:opacity-40`}>
      <LocateFixed size={14} /> {waiting ? 'Finding you…' : 'Check where I am'}
    </button>
  )
}

function PointThePhone() {
  const { active, heading, problem, toggle } = useCompass()
  return (
    <>
      <button aria-pressed={active} onClick={() => void toggle()}
        className={`${buttonClass} aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-700`}>
        {active ? 'Stop pointing' : 'Point the phone'}
      </button>
      {(problem || (active && heading !== null)) && (
        <p aria-live="polite" className={`w-full text-xs ${problem ? 'text-amber-700' : 'text-zinc-600'}`}>
          {problem ?? `The phone points to ${heading}° (true north).`}
        </p>
      )}
    </>
  )
}

export default function PhoneControls() {
  const [features] = useState(currentPhoneFeatures)
  const mode = useMapStore((s) => s.searchMode)
  if (!features.location && !features.compass) return null

  return (
    <div className="flex flex-wrap gap-2">
      {features.location && <CheckWhereIAm />}
      {features.compass && mode !== 'sight' && <PointThePhone />}
    </div>
  )
}
