import { useShallow } from 'zustand/react/shallow'
import { useMapStore } from '../../store/useMapStore'
import { RANGES } from '../../services/share'
import Slider from '../Slider'

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

const buttonStyle = (active: boolean) =>
  `rounded border px-0 py-1 text-xs font-semibold ${
    active
      ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
      : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
  }`

/** Direction, width and the height above the horizon. */
export default function DirectionSection() {
  const { azimuth, fov, panoramic, target, set } = useMapStore(
    useShallow((s) => ({
      azimuth: s.azimuth, fov: s.fov, panoramic: s.panoramicMode,
      target: s.targetAltitudeDeg, set: s.set,
    })),
  )

  return (
    <div className="flex flex-col gap-3">
      <div>
        {!panoramic && (
          <Slider label="Direction" value={azimuth} unit="°" {...RANGES.azimuth}
            suffix={COMPASS[Math.round(azimuth / 45) % 8]}
            help="Clockwise from true north. Drag the arrow on the map to turn it."
            onChange={(v) => set({ azimuth: v })} />
        )}
        {panoramic && <h2 className="text-sm font-semibold text-zinc-700">Direction</h2>}
        <div className="mt-1 grid grid-cols-[1.6fr_repeat(8,1fr)] gap-0.5">
          <button aria-pressed={panoramic} onClick={() => set({ panoramicMode: !panoramic })}
            className={buttonStyle(panoramic)}>
            360°
          </button>
          {COMPASS.map((name, i) => {
            const active = !panoramic && azimuth === i * 45
            return (
              <button key={name} aria-pressed={active} className={buttonStyle(active)}
                onClick={() => set({ azimuth: i * 45, panoramicMode: false })}>
                {name}
              </button>
            )
          })}
        </div>
      </div>
      {!panoramic && (
        <Slider label="Width of view" value={fov} unit="°" {...RANGES.fov}
          onChange={(v) => set({ fov: v })} />
      )}
      <Slider label="Free above" value={target} unit="°" {...RANGES.targetAltitudeDeg}
        help="Height above the horizon that must be free."
        onChange={(v) => set({ targetAltitudeDeg: v })} />
    </div>
  )
}
