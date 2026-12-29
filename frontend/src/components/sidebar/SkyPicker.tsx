import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import {
  addDays, clock, dayLabel, eventName, isoDay, PLANETS, timeZoneName, type Planet,
} from '../../services/aim'
import { useSkyAim } from '../../hooks/useSky'
import { useMapStore } from '../../store/useMapStore'
import { buttonClass } from '../ResultsPanel'
import { selectClass } from './controls'

const inputClass = 'min-w-0 rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800'

/** Date and time of a sky goal, and where that points. */
export default function SkyPicker() {
  const { goal, date, time, planet, turned, mode, set, followSky } = useMapStore(
    useShallow((s) => ({
      goal: s.skyGoal, date: s.skyDate, time: s.skyTime, planet: s.skyBody,
      turned: s.skyTurned, mode: s.searchMode, set: s.set, followSky: s.followSky,
    })),
  )
  const { sky, what, at, aim } = useSkyAim()
  if (!goal) return null

  const follow = turned && (
    <p className="text-amber-700">
      Direction changed by you.{' '}
      <button className="font-semibold underline" onClick={followSky}>
        {what ? 'Follow the date' : 'All around again'}
      </button>
    </p>
  )
  if (!what) {
    return (
      <div className="mt-2 flex flex-col gap-1 text-xs text-zinc-600">
        <p>Rates the whole circle above 10°, and shows which directions are free.</p>
        {follow}
      </div>
    )
  }

  const next = aim?.next
  return (
    <div className="mt-2 flex flex-col gap-1.5 text-xs text-zinc-600">
      {goal === 'planet' && (
        <div className="flex gap-1">
          <select aria-label="Planet" value={planet} className={`${selectClass} flex-1`}
            onChange={(e) => set({ skyBody: e.target.value as Planet })}>
            {PLANETS.map((name) => <option key={name}>{name}</option>)}
          </select>
          <input type="time" aria-label="Time" value={time} className={inputClass}
            onChange={(e) => e.target.value && set({ skyTime: e.target.value })} />
        </div>
      )}
      <div className="flex items-center gap-1">
        <button className={buttonClass} aria-label="Previous day"
          onClick={() => set({ skyDate: addDays(date, -1) })}>
          <ChevronLeft size={14} />
        </button>
        <input type="date" aria-label="Date" value={date} className={`${inputClass} flex-1`}
          onChange={(e) => e.target.value && set({ skyDate: e.target.value })} />
        <button className={buttonClass} aria-label="Next day"
          onClick={() => set({ skyDate: addDays(date, 1) })}>
          <ChevronRight size={14} />
        </button>
        <button className={buttonClass} onClick={() => set({ skyDate: isoDay(new Date()) })}>
          Today
        </button>
      </div>
      {!at ? (
        <p>
          {mode === 'point' ? 'Set a position' : 'Draw an area'} to get the direction.
        </p>
      ) : !sky || !aim ? (
        <p>Calculating…</p>
      ) : aim.problem ? (
        <p className="font-semibold text-amber-700">
          {aim.problem}{' '}
          {next && (
            <button className="underline" onClick={() => set({
              skyDate: isoDay(next), ...(goal === 'planet' && { skyTime: clock(next) }),
            })}>
              Use {dayLabel(next)}{goal === 'planet' && `, ${clock(next)}`}
            </button>
          )}
        </p>
      ) : (
        aim.moment && (
          <p>
            {what.body === 'Sun' || what.body === 'Moon'
              ? `Official ${eventName(what.body, what.kind)} on ${dayLabel(aim.moment)} at ` +
                `${clock(aim.moment)}, towards ${aim.azimuth}°.`
              : `${what.body} on ${dayLabel(aim.moment)} at ${clock(aim.moment)}: ` +
                `towards ${aim.azimuth}°.`}
          </p>
        )
      )}
      <p className="text-zinc-500">Times are in {timeZoneName()}.</p>
      {follow}
    </div>
  )
}
