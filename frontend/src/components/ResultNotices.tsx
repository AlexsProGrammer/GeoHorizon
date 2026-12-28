import { AlertTriangle, Info, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { activeWarnings, useMapStore } from '../store/useMapStore'
import { warningText } from '../services/warnings'

const NOTICE_MS = 6000

/** Data notes behind one button, and short messages. */
export default function ResultNotices() {
  const warnings = useMapStore(activeWarnings)
  const seen = useMapStore((s) => s.seenNotes)
  const notice = useMapStore((s) => s.notice)
  const showNotice = useMapStore((s) => s.showNotice)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => showNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [notice, showNotice])

  // Opens by itself once for each new code.
  useEffect(() => {
    const fresh = warnings.map((w) => w.code).filter((code) => !seen.includes(code))
    if (fresh.length) {
      useMapStore.getState().seeNotes(fresh)
      setOpen(true)
    } else if (!warnings.length) setOpen(false)
  }, [warnings, seen])

  return (
    <>
      {warnings.length > 0 && (
        <button onClick={() => setOpen(!open)} aria-expanded={open}
          className="pointer-events-auto flex items-center gap-1.5 self-start rounded-full border border-amber-300 bg-amber-50/95 px-3 py-1.5 text-xs font-semibold text-amber-800 shadow-lg max-md:min-h-11">
          <AlertTriangle size={14} /> Data notes ({warnings.length})
        </button>
      )}
      {open && warnings.length > 0 && (
        <div className="pointer-events-auto flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50/95 px-3 py-2 text-xs text-amber-800 shadow-lg">
          <ul className="flex min-w-0 flex-1 flex-col gap-1.5">
            {warnings.map((warning) => (
              <li key={warning.code}>{warningText(warning)}</li>
            ))}
          </ul>
          <button onClick={() => setOpen(false)} aria-label="Close data notes"
            className="shrink-0 rounded p-1 hover:bg-amber-100">
            <X size={14} />
          </button>
        </div>
      )}
      {notice && (
        <p className="flex items-start gap-2 rounded-lg border border-zinc-300 bg-white/95 px-3 py-2 text-xs text-zinc-700 shadow-lg">
          <Info size={14} className="mt-0.5 shrink-0" /> {notice}
        </p>
      )}
    </>
  )
}
