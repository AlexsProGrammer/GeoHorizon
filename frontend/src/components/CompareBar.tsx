import { useCompareStore } from '../store/useCompareStore'
import CompareDialog from './CompareDialog'

/** While spots are ticked: how many, and the way to the comparison. */
export default function CompareBar() {
  const count = useCompareStore((s) => s.picks.length)
  const open = useCompareStore((s) => s.open)
  const { show, clear } = useCompareStore.getState()
  if (open) return <CompareDialog />
  if (!count) return null

  return (
    <div className="pointer-events-auto flex items-center gap-2 self-start rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 text-xs text-zinc-700 shadow-lg">
      {count === 1 ? '1 spot ticked, tick one more' : `${count} spots ticked`}
      <button onClick={show} disabled={count < 2}
        className="rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">
        Compare
      </button>
      <button onClick={clear} className="font-semibold text-zinc-600 underline">Clear</button>
    </div>
  )
}
