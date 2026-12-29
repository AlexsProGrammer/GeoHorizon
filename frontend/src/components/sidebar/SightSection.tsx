import { X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useMapStore } from '../../store/useMapStore'
import Slider from '../Slider'

/** What "See a target" looks for. */
export default function SightSection() {
  const { target, height, setTarget, setHeight } = useMapStore(
    useShallow((s) => ({
      target: s.sightTarget, height: s.sightHeight,
      setTarget: s.setSightTarget, setHeight: s.setSightHeight,
    })),
  )

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-zinc-700">From where can I see this?</h2>
      {target ? (
        <p className="flex items-center gap-2 text-sm text-zinc-800">
          <span className="min-w-0 flex-1">
            {target.name ?? 'Target'}
            <span className="block text-xs text-zinc-500">
              {target.lat.toFixed(5)}, {target.lng.toFixed(5)}
            </span>
          </span>
          <button onClick={() => setTarget(null)} aria-label="Remove the target"
            className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
            <X size={14} />
          </button>
        </p>
      ) : (
        <p className="text-sm text-zinc-600">
          Search for a peak above, or click the target on the map. Then draw the area to look from.
        </p>
      )}
      <Slider label="Height of the target above the ground" value={height} unit=" m" min={0}
        max={100} step={1} help="For example 10 m for a chapel."
        onChange={setHeight} />
    </section>
  )
}
