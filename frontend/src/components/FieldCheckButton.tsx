import { useState } from 'react'
import { useSkyView } from '../hooks/useSky'
import { crossingText, dayLabel } from '../services/aim'
import type { PointView } from '../services/api'
import { fieldCheckRow } from '../services/fieldCheck'
import { useMapStore, viewOfCone } from '../store/useMapStore'
import { buttonClass } from './ResultsPanel'

export default function FieldCheckButton({ result }: { result: PointView }) {
  const [copied, setCopied] = useState<{ row: string; done: boolean } | null>(null)
  const { view: sky } = useSkyView()

  async function copy() {
    const state = useMapStore.getState()
    const moment = sky?.crossing
      ? `${dayLabel(sky.crossing.time)}: ` +
        crossingText(sky.body, sky.kind, sky.crossing, sky.official)
      : undefined
    const row = fieldCheckRow(result, viewOfCone(state), state.goal, moment)
    try {
      // Only available over HTTPS or on localhost.
      await navigator.clipboard.writeText(row)
      setCopied({ row, done: true })
    } catch {
      setCopied({ row, done: false })
    }
  }

  return (
    <>
      <button className={buttonClass} onClick={() => void copy()}>
        {copied?.done ? 'Copied' : 'Copy for the field check'}
      </button>
      {copied && !copied.done && (
        <input readOnly value={copied.row} aria-label="Row for the field check"
          onFocus={(e) => e.target.select()}
          className="w-full rounded border border-zinc-300 px-1.5 py-1 text-xs text-zinc-700" />
      )}
    </>
  )
}
