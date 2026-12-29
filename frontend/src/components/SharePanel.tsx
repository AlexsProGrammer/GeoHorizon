import { useState } from 'react'
import { useMapStore } from '../store/useMapStore'
import { encodeView } from '../services/share'
import FavouritesPanel, { viewOf } from './FavouritesPanel'
import { buttonClass } from './ResultsPanel'

const linkOf = (view: string) => `${location.origin}${location.pathname}#${view}`

/** A link to the current view, and the favourites. */
export default function SharePanel() {
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  async function copy() {
    const url = linkOf(encodeView(viewOf(useMapStore.getState())))
    setLink(url)
    try {
      // Only available over HTTPS or on localhost.
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex flex-col gap-2 text-xs">
      <button onClick={() => void copy()} className={`${buttonClass} self-start`}>
        Copy link
      </button>
      {link && (
        <>
          <p className="text-zinc-500">{copied ? 'Copied.' : 'Copy the link from here:'}</p>
          <input
            readOnly
            value={link}
            aria-label="Link to this view"
            onFocus={(e) => e.target.select()}
            className="w-full rounded border border-zinc-300 px-1.5 py-1 text-zinc-700"
          />
        </>
      )}

      <FavouritesPanel />
    </div>
  )
}
