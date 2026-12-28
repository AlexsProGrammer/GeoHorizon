import { useShallow } from 'zustand/react/shallow'
import { useMapStore } from '../../store/useMapStore'
import { PRESETS } from '../../services/presets'
import { buttonClass } from '../ResultsPanel'
import { segmentClass } from './controls'

export default function GoalSection() {
  const { goal, set } = useMapStore(useShallow((s) => ({ goal: s.goal, set: s.set })))

  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-zinc-700">What do you want to see?</h2>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1">
        {(['sky', 'far'] as const).map((value) => (
          <button key={value} aria-pressed={goal === value} onClick={() => set({ goal: value })}
            className={segmentClass(goal === value)}>
            {value === 'sky' ? 'Sky / horizon' : 'Far landscape'}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {PRESETS.map((preset) => (
          <button key={preset.label} onClick={() => set(preset.settings)} className={buttonClass}>
            {preset.label}
          </button>
        ))}
      </div>
    </section>
  )
}
