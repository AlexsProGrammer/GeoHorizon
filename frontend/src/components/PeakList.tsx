import { useState } from 'react'
import type { PointView } from '../services/api'
import { peakText, visiblePeaks } from '../services/peaks'
import { useMapStore } from '../store/useMapStore'

const SHOWN = 5

/** The named peaks that can be seen from here. */
export default function PeakList({ result }: { result: PointView }) {
  const [all, setAll] = useState(false)
  if (!result.peaks) return null
  const peaks = visiblePeaks(result)
  const unknown = result.peaks.filter((p) => p.visible === null).length

  return (
    <div className="mt-1.5">
      <p>
        <span className="text-zinc-500">Peaks you can see: </span>
        {peaks.length === 0 && 'no named one.'}
        {(all ? peaks : peaks.slice(0, SHOWN)).map((peak, i) => (
          <span key={`${peak.lng} ${peak.lat}`}>
            {i > 0 && ', '}
            <button className="underline decoration-dotted" title="Show on the map"
              onClick={() => useMapStore.getState().focusOn([peak.lng, peak.lat])}>
              {peakText(peak)}
            </button>
          </span>
        ))}
        {peaks.length > SHOWN && (
          <button className="ml-1 font-semibold text-emerald-700 underline"
            onClick={() => setAll(!all)}>
            {all ? 'fewer' : `and ${peaks.length - SHOWN} more`}
          </button>
        )}
      </p>
      {unknown > 0 && (
        <p className="text-zinc-500">
          {unknown === 1 ? '1 peak lies' : `${unknown} peaks lie`} beyond the checked distance.
        </p>
      )}
      {result.meta.peaks_limited && (
        <p className="text-zinc-500">
          Peaks are only named where a .pbf file was imported; the terrain reaches farther.
        </p>
      )}
    </div>
  )
}
