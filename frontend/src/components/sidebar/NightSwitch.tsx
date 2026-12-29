import { Eye, Moon, Sun } from 'lucide-react'
import { NIGHT_MODES } from '../../services/night'
import { useMapStore } from '../../store/useMapStore'

const MODES = {
  off: { label: 'Light', Icon: Sun },
  dark: { label: 'Dark', Icon: Moon },
  red: { label: 'Red', Icon: Eye },
}

/** Red keeps the eyes adapted to the dark. */
export default function NightSwitch() {
  const night = useMapStore((s) => s.night)
  const setNight = useMapStore((s) => s.setNight)
  return (
    <div role="group" aria-label="Night mode" className="flex rounded-lg bg-zinc-100 p-0.5">
      {NIGHT_MODES.map((mode) => {
        const { label, Icon } = MODES[mode]
        return (
          <button key={mode} aria-pressed={night === mode} onClick={() => setNight(mode)}
            aria-label={label} title={label}
            className={`flex items-center justify-center rounded-md p-1 ${
              night === mode ? 'bg-white text-emerald-700 shadow-sm' : 'text-zinc-600'
            }`}>
            <Icon size={14} />
          </button>
        )
      })}
    </div>
  )
}
