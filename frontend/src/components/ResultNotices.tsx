import { AlertTriangle, Info } from 'lucide-react'
import { useEffect } from 'react'
import { currentRun, isOutdated, useMapStore } from '../store/useMapStore'
import { isRunning } from '../services/jobTracker'

const NOTICE_MS = 6000

/** Warnings of the result, the outdated flag and short messages. */
export default function ResultNotices() {
  const { result, jobState, warnings: jobWarnings } = useMapStore(currentRun)
  const outdated = useMapStore(isOutdated)
  const notice = useMapStore((s) => s.notice)
  const showNotice = useMapStore((s) => s.showNotice)
  // While a new calculation runs, its warnings count, not those of the old result.
  const warnings = isRunning(jobState) || !result ? jobWarnings : result.meta.warnings

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => showNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, showNotice])

  return (
    <>
      {notice && (
        <p className="flex items-start gap-2 rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 text-xs text-zinc-700 shadow-lg">
          <Info size={14} className="mt-0.5 shrink-0" /> {notice}
        </p>
      )}
      {outdated && (
        <p className="rounded-lg border border-amber-300 bg-amber-50/95 px-3 py-2 text-xs font-semibold text-amber-800 shadow-lg">
          Settings changed, calculate again.
        </p>
      )}
      {warnings.map((warning) => (
        <p
          key={warning.code}
          className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50/95 px-3 py-2 text-xs text-amber-800 shadow-lg"
        >
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          {warning.message}
          {warning.code === 'NO_OBSTACLE_DATA' && ' Trees are not considered.'}
        </p>
      ))}
    </>
  )
}
