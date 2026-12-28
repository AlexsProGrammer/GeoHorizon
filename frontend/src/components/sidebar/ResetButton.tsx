import { RotateCcw } from 'lucide-react'
import { useMapStore } from '../../store/useMapStore'

export default function ResetButton() {
  const reset = useMapStore((s) => s.reset)
  return (
    <button onClick={reset}
      className="flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800">
      <RotateCcw size={13} /> Reset
    </button>
  )
}
