import { pickKey, useCompareStore, type Pick } from '../store/useCompareStore'
import { buttonClass } from './ResultsPanel'

export const useIsPicked = (at: { lng: number; lat: number }) =>
  useCompareStore((s) => s.picks.some((p) => pickKey(p) === pickKey(at)))

/** Tick a spot for the comparison, or untick it. */
export default function CompareButton({ pick }: { pick: Pick }) {
  const picked = useIsPicked(pick)
  const toggle = useCompareStore((s) => s.toggle)
  return (
    <button aria-pressed={picked} onClick={() => toggle(pick)}
      className={`${buttonClass} aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-700`}>
      {picked ? '✓ In comparison' : 'Add to comparison'}
    </button>
  )
}

export function CompareCheck({ pick, label }: { pick: Pick; label: string }) {
  const picked = useIsPicked(pick)
  const toggle = useCompareStore((s) => s.toggle)
  return (
    <input type="checkbox" aria-label={label} title="Compare" checked={picked}
      onClick={(e) => e.stopPropagation()} onChange={() => toggle(pick)}
      className="h-4 w-4 shrink-0 accent-emerald-600" />
  )
}
