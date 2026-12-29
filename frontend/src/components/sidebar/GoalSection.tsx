import { useShallow } from 'zustand/react/shallow'
import { useMapStore } from '../../store/useMapStore'
import { SKY_GOALS } from '../../services/presets'
import { buttonClass } from '../ResultsPanel'
import { segmentClass } from './controls'
import SkyPicker from './SkyPicker'

export default function GoalSection() {
  const { goal, skyGoal, set, chooseSkyGoal } = useMapStore(
    useShallow((s) => ({
      goal: s.goal, skyGoal: s.skyGoal, set: s.set, chooseSkyGoal: s.chooseSkyGoal,
    })),
  )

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
        {SKY_GOALS.map(({ key, label }) => (
          <button key={key} aria-pressed={skyGoal === key}
            // A second press keeps the cone and forgets the goal.
            onClick={() => chooseSkyGoal(skyGoal === key ? null : key)}
            className={`${buttonClass} aria-pressed:border-emerald-600 aria-pressed:bg-emerald-50 aria-pressed:text-emerald-700`}>
            {label}
          </button>
        ))}
      </div>
      <SkyPicker />
    </section>
  )
}
