import { useState } from 'react'
import { X } from 'lucide-react'
import { useMapStore, type MapState } from '../store/useMapStore'
import {
  addFavourite,
  decodeView,
  encodeView,
  loadFavourites,
  saveFavourites,
  type Favourite,
  type SharedView,
} from '../services/share'
import { buttonClass } from './ResultsPanel'

const viewOf = (state: MapState): SharedView => ({
  ...state,
  vertices: state.searchPolygon
    ? (state.searchPolygon.geometry.coordinates[0].slice(0, -1) as [number, number][])
    : null,
})

const linkOf = (view: string) => `${location.origin}${location.pathname}#${view}`

/** A link to the current view, and views saved in this browser. */
export default function SharePanel() {
  const [favourites, setFavourites] = useState(() => loadFavourites(localStorage))
  const [name, setName] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  function update(list: Favourite[]) {
    setFavourites(list)
    saveFavourites(localStorage, list)
  }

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

  function save() {
    const view = encodeView(viewOf(useMapStore.getState()))
    update(addFavourite(favourites, { name: name.trim(), view }))
    setName('')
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

      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) save()
        }}
        className="flex gap-1"
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name this view"
          aria-label="Name of the favourite"
          maxLength={60}
          className="min-w-0 flex-1 rounded border border-zinc-300 px-1.5 py-1 text-zinc-800"
        />
        <button type="submit" disabled={!name.trim()} className={`${buttonClass} disabled:opacity-40`}>
          Save
        </button>
      </form>

      <ul className="flex flex-col gap-1">
        {favourites.map((favourite) => (
          <li key={favourite.name} className="flex items-center gap-1">
            <button
              onClick={() => {
                const view = decodeView(favourite.view)
                if (view) useMapStore.getState().openView(view)
              }}
              className="min-w-0 flex-1 truncate text-left font-medium text-emerald-700 hover:underline"
            >
              {favourite.name}
            </button>
            <button
              onClick={() => update(favourites.filter((f) => f.name !== favourite.name))}
              aria-label={`Delete ${favourite.name}`}
              className="rounded p-1 text-zinc-500 hover:bg-zinc-100"
            >
              <X size={12} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
