import { Crosshair, Eye, Map as MapIcon } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useMapStore, type SearchMode } from '../../store/useMapStore'
import { isRunning } from '../../services/jobTracker'
import { segmentClass } from './controls'

const MODES = [
  { mode: 'point', label: 'One place', Icon: Crosshair },
  { mode: 'area', label: 'Find places', Icon: MapIcon },
  { mode: 'sight', label: 'See a target', Icon: Eye },
] as const

export default function ModeTabs() {
  const { searchMode, runs, setSearchMode } = useMapStore(
    useShallow((s) => ({ searchMode: s.searchMode, runs: s.runs, setSearchMode: s.setSearchMode })),
  )
  /** Progress on the tab of the other mode, whose job is otherwise not shown. */
  const tabProgress = (mode: SearchMode) =>
    mode !== searchMode && isRunning(runs[mode].jobState) && (
      <ProgressRing percent={runs[mode].progress} />
    )

  return (
    <div className="grid grid-cols-3 gap-1 rounded-lg bg-zinc-100 p-1">
      {MODES.map(({ mode, label, Icon }) => (
        <button key={mode} aria-pressed={searchMode === mode} onClick={() => setSearchMode(mode)}
          className={`${segmentClass(searchMode === mode)} flex-col !gap-0.5 !text-xs`}>
          <span className="flex items-center gap-1"><Icon size={15} /> {tabProgress(mode)}</span>{label}
        </button>
      ))}
    </div>
  )
}

function ProgressRing({ percent }: { percent: number }) {
  return (
    <svg viewBox="0 0 16 16" role="img" aria-label={`Calculating, ${percent}%`}
      className="h-4 w-4 -rotate-90 text-emerald-600">
      <circle cx="8" cy="8" r="6" fill="none" stroke="#d4d4d8" strokeWidth="2.5" />
      {/* At least a small arc, so that a job that has just started shows too. */}
      <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="2.5"
        pathLength={100} strokeDasharray={`${Math.max(8, percent)} 100`} />
    </svg>
  )
}
