import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { currentRun, MODES, useMapStore } from '../store/useMapStore'
import { ResultContent, resultHeadline } from './BottomPanel'
import NightSwitch from './sidebar/NightSwitch'
import CalculateBar from './sidebar/CalculateBar'
import ResetButton from './sidebar/ResetButton'
import SettingsContent from './sidebar/SettingsContent'
import { segmentClass } from './sidebar/controls'

type Height = 'closed' | 'half' | 'full'
const HEIGHTS: Height[] = ['closed', 'half', 'full']
const CLASSES: Record<Height, string> = { closed: '', half: 'h-[50dvh]', full: 'h-[88dvh]' }
const DRAG_PX = 40

/** The phone panel: it holds either the settings or the result. */
export default function BottomSheet() {
  const [height, setHeight] = useState<Height>('half')
  const [tab, setTab] = useState<'settings' | 'result'>('settings')
  const dragStart = useRef<number | null>(null)
  const { hasResult, headline } = useMapStore(
    useShallow((s) => ({
      // A point that was checked from a list can be left again.
      hasResult:
        currentRun(s).result !== null ||
        (s.searchMode === 'point' && s.cameFrom !== null && s.runs[s.cameFrom].result !== null),
      headline: resultHeadline(s),
    })),
  )
  const shown = hasResult ? tab : 'settings'

  useEffect(
    () =>
      useMapStore.subscribe((state, before) => {
        if ((state.selected !== null && state.selected !== before.selected) ||
          (state.sightSelected !== null && state.sightSelected !== before.sightSelected)) {
          setTab('result')
          setHeight('half')
        }
        for (const mode of MODES) {
          const [run, old] = [state.runs[mode], before.runs[mode]]
          // The map should be visible while it calculates.
          if (run.submission !== old.submission && run.jobState === 'QUEUED') setHeight('closed')
          if (run.result && run.result !== old.result) {
            setTab('result')
            setHeight('half')
          }
        }
      }),
    [],
  )

  function release(e: PointerEvent) {
    if (dragStart.current === null) return
    const up = dragStart.current - e.clientY
    dragStart.current = null
    const index = HEIGHTS.indexOf(height)
    if (Math.abs(up) < DRAG_PX) setHeight(HEIGHTS[(index + 1) % HEIGHTS.length]) // a tap
    else setHeight(HEIGHTS[Math.min(2, Math.max(0, index + Math.sign(up)))])
  }

  return (
    <section aria-label="Panel"
      className={`gh-sheet flex shrink-0 flex-col rounded-t-xl border-t border-zinc-200 bg-white shadow-[0_-2px_10px_rgb(0_0_0/12%)] ${CLASSES[height]}`}>
      <button
        aria-label="Resize the panel"
        aria-expanded={height !== 'closed'}
        onPointerDown={(e) => {
          dragStart.current = e.clientY
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerUp={release}
        onPointerCancel={() => (dragStart.current = null)}
        // Keyboard only; pointers are handled above.
        onClick={(e) => e.detail === 0 && setHeight(HEIGHTS[(HEIGHTS.indexOf(height) + 1) % 3])}
        className="flex shrink-0 touch-none flex-col items-center justify-center gap-1"
      >
        <span className="h-1 w-10 rounded-full bg-zinc-300" />
        <span className="text-sm font-semibold text-zinc-700">{headline ?? 'GeoHorizon'}</span>
      </button>
      {height !== 'closed' && (
        <>
          <div className="flex shrink-0 items-center gap-2 px-4 pb-2">
            {hasResult && (
              <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-zinc-100 p-1">
                {(['result', 'settings'] as const).map((value) => (
                  <button key={value} aria-pressed={shown === value} onClick={() => setTab(value)}
                    className={segmentClass(shown === value)}>
                    {value === 'result' ? 'Result' : 'Settings'}
                  </button>
                ))}
              </div>
            )}
            <span className="ml-auto flex items-center gap-1">
              <NightSwitch />
              <ResetButton />
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-3">
            {shown === 'result' ? <ResultContent /> : <SettingsContent />}
          </div>
        </>
      )}
      <CalculateBar />
    </section>
  )
}
