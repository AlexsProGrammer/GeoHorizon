import { useEffect } from 'react'
import { AlertTriangle, CheckCircle2, Loader2, X } from 'lucide-react'
import { currentRun, useMapStore } from '../store/useMapStore'
import { isRunning } from '../services/jobTracker'
import { formatDuration, remainingSeconds } from '../services/request'

const COMPLETE_MS = 3000

export default function ProgressBar() {
  const {
    jobState, progress, step, errorMessage, connectionLost, resultError, workerMissing,
    scoringSince, pendingKey,
  } = useMapStore(currentRun)
  const loadResult = useMapStore((s) => s.loadResult)
  const dismiss = useMapStore((s) => s.dismissJob)

  // Once the result has arrived; failures stay.
  const complete = jobState === 'SUCCESS' && pendingKey === null && resultError === null
  useEffect(() => {
    if (!complete) return
    const timer = setTimeout(dismiss, COMPLETE_MS)
    return () => clearTimeout(timer)
  }, [complete, dismiss])

  if (!jobState) return null

  const running = isRunning(jobState)
  const failed = jobState === 'FAILURE' || resultError !== null
  const cancelled = jobState === 'CANCELLED'
  const title = resultError
    ? 'Could not load the result'
    : jobState === 'FAILURE'
      ? 'Calculation failed'
      : cancelled
        ? 'Cancelled'
        : workerMissing
          ? 'The calculation service is not running'
          : step || jobState
  const remaining =
    running && scoringSince ? remainingSeconds(scoringSince, progress, Date.now()) : null

  return (
    <div
      className={`pointer-events-auto rounded-lg border p-3 shadow-lg backdrop-blur ${
        failed
          ? 'border-red-300 bg-red-50/95'
          : cancelled
            ? 'border-amber-300 bg-amber-50/95'
            : 'border-zinc-200 bg-white/90'
      }`}
    >
      <div className="flex items-center gap-2 text-sm font-medium text-zinc-700">
        {failed ? (
          <AlertTriangle size={16} className="shrink-0 text-red-700" />
        ) : running ? (
          <Loader2 size={16} className="shrink-0 animate-spin" />
        ) : (
          <CheckCircle2 size={16} className="shrink-0" />
        )}
        <span>{title}</span>
        {running && <span className="ml-auto font-semibold text-zinc-800">{progress}%</span>}
        {!running && (
          <button
            onClick={dismiss}
            aria-label="Dismiss"
            className="ml-auto rounded p-1 text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {(errorMessage || resultError) && (
        <p className="mt-2 break-words rounded bg-red-100 px-2 py-1.5 text-xs leading-snug text-red-700">
          {resultError ?? errorMessage}
        </p>
      )}
      {resultError && (
        <button
          onClick={() => void loadResult()}
          className="mt-2 rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-700"
        >
          Try again
        </button>
      )}
      {running && connectionLost && (
        <p className="mt-2 text-xs text-amber-700">Connection lost. Reconnecting…</p>
      )}
      {remaining !== null && (
        <p className="mt-1 text-xs text-zinc-500">About {formatDuration(remaining)} left</p>
      )}
      {running && (
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-zinc-200">
          <div
            className="h-full rounded-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${progress}%` }}
          />
        </div>
      )}
    </div>
  )
}
