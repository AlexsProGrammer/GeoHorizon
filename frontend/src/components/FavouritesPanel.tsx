import { useEffect, useState } from 'react'
import { Pencil, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import type { Seen } from '../services/api'
import { seenText, type ServerFavourite } from '../services/favourites'
import { fieldCheckRow } from '../services/fieldCheck'
import { runPoint } from '../services/pointJob'
import { buildRequest } from '../services/request'
import { decodeView, encodeView, type SharedView } from '../services/share'
import { useFavouritesStore } from '../store/useFavouritesStore'
import { useMapStore, type MapState } from '../store/useMapStore'
import { CompareCheck } from './CompareButton'
import { buttonClass } from './ResultsPanel'
import { Check, selectClass } from './sidebar/controls'

export const viewOf = (state: MapState): SharedView => ({
  ...state,
  vertices: state.searchPolygon
    ? (state.searchPolygon.geometry.coordinates[0].slice(0, -1) as [number, number][])
    : null,
})

export function openFavourite(view: string) {
  const decoded = decodeView(view)
  if (decoded) useMapStore.getState().openView(decoded)
}

const isPoint = (favourite: ServerFavourite) => decodeView(favourite.view)?.searchMode === 'point'

/** The app's answer for a visited place, next to what was seen there. */
async function fieldRow(favourite: ServerFavourite): Promise<string | null> {
  const saved = decodeView(favourite.view)
  if (!saved?.observer) return null
  const state = useMapStore.getState()
  const input = { ...state, ...saved, searchMode: 'point' as const, dataset: saved.dataset ?? state.dataset }
  const request = buildRequest(input)
  if (!request || !('lat' in request)) return null
  const result = await runPoint(request)
  const view = { azimuth: request.azimuth, fov: request.fov, target: request.target_altitude_deg }
  return fieldCheckRow(result, view, saved.goal ?? state.goal, undefined,
    { type: favourite.name, seen: seenText(favourite) })
}

function FieldRows({ visited }: { visited: ServerFavourite[] }) {
  const [rows, setRows] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function make() {
    setBusy(true)
    const made: string[] = []
    try {
      for (const favourite of visited) {
        const row = await fieldRow(favourite)
        if (row) made.push(row)
      }
      setRows(made.join('\n'))
    } catch (error) {
      useMapStore.getState().showNotice(
        `Could not make the rows: ${error instanceof Error ? error.message : String(error)}`)
    }
    setBusy(false)
  }

  return (
    <>
      <button className={`${buttonClass} self-start disabled:opacity-40`} disabled={busy}
        onClick={() => void make()}>
        {busy ? 'Calculating…' : 'Rows for the field check'}
      </button>
      {rows !== null && (
        <textarea readOnly value={rows} rows={3} aria-label="Rows for the field check"
          onFocus={(e) => e.target.select()}
          className="w-full rounded border border-zinc-300 px-1.5 py-1 text-zinc-700" />
      )}
    </>
  )
}

function Editor({ favourite, done }: { favourite: ServerFavourite; done: () => void }) {
  const [note, setNote] = useState(favourite.note ?? '')
  const [day, setDay] = useState(favourite.visited_on ?? '')
  const [seen, setSeen] = useState<Seen | ''>(favourite.seen ?? '')
  const change = useFavouritesStore((s) => s.change)
  const field = 'rounded border border-zinc-300 bg-white px-1.5 py-1 text-zinc-800'

  return (
    <form className="flex flex-col gap-1.5 rounded border border-zinc-200 p-2"
      onSubmit={(e) => {
        e.preventDefault()
        void change(favourite.id, {
          note: note.trim() || null, visited_on: day || null, seen: seen || null,
        }).then(done)
      }}>
      <label className="flex flex-col gap-1">
        Note
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={2}
          className={field} />
      </label>
      {isPoint(favourite) && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 font-semibold text-zinc-700">I was here</legend>
          <label className="flex items-center justify-between gap-2">
            Date
            <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={field} />
          </label>
          <label className="flex items-center justify-between gap-2">
            What I really saw
            <select value={seen} className={selectClass}
              onChange={(e) => setSeen(e.target.value as Seen | '')}>
              <option value="">–</option>
              <option value="open">Open</option>
              <option value="partly">Partly blocked</option>
              <option value="blocked">Blocked</option>
            </select>
          </label>
        </fieldset>
      )}
      <button type="submit" className={`${buttonClass} self-start`}>Keep</button>
    </form>
  )
}

/** Views kept on the server, so that every device sees the same ones. */
export default function FavouritesPanel() {
  const { favourites, error, offer, showOnMap } = useFavouritesStore(
    useShallow((s) => ({
      favourites: s.favourites, error: s.error, offer: s.offer, showOnMap: s.showOnMap,
    })),
  )
  const { load, save, remove, copyLocal, dismissOffer, setShowOnMap } = useFavouritesStore.getState()
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const visited = favourites.filter((f) => (f.seen || f.visited_on) && isPoint(f))

  useEffect(() => void load(), [load])

  return (
    <>
      <p className="text-zinc-500">
        There is no login: everyone in your network sees and can change these favourites.
      </p>
      {error && (
        <p className="font-semibold text-red-600">The favourites are not available: {error}</p>
      )}
      {offer.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 p-2 text-amber-800">
          This browser has {offer.length} favourite{offer.length === 1 ? '' : 's'} of its own.
          <button className={buttonClass} onClick={() => void copyLocal()}>Copy to the server</button>
          <button className="underline" onClick={dismissOffer}>No thanks</button>
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          void save(name.trim(), encodeView(viewOf(useMapStore.getState())))
          setName('')
        }}
        className="flex gap-1"
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this view"
          aria-label="Name of the favourite" maxLength={60}
          className="min-w-0 flex-1 rounded border border-zinc-300 px-1.5 py-1 text-zinc-800" />
        <button type="submit" disabled={!name.trim()} className={`${buttonClass} disabled:opacity-40`}>
          Save
        </button>
      </form>

      <ul aria-label="Favourites" className="flex flex-col gap-1">
        {favourites.map((favourite) => (
          <li key={favourite.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              {isPoint(favourite) && favourite.lng !== null && (
                <CompareCheck label={`Compare ${favourite.name}`}
                  pick={{ label: favourite.name, lng: favourite.lng, lat: favourite.lat! }} />
              )}
              <button onClick={() => openFavourite(favourite.view)}
                title={seenText(favourite) || undefined}
                className="min-w-0 flex-1 truncate text-left font-medium text-emerald-700 hover:underline">
                {favourite.name}
                {favourite.visited_on && <span className="text-zinc-500"> · visited</span>}
              </button>
              <button onClick={() => setEditing(editing === favourite.id ? null : favourite.id)}
                aria-label={`Note and visit of ${favourite.name}`}
                aria-expanded={editing === favourite.id}
                className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
                <Pencil size={12} />
              </button>
              <button onClick={() => void remove(favourite.id)} aria-label={`Delete ${favourite.name}`}
                className="rounded p-1 text-zinc-500 hover:bg-zinc-100">
                <X size={12} />
              </button>
            </div>
            {editing === favourite.id && (
              <Editor favourite={favourite} done={() => setEditing(null)} />
            )}
          </li>
        ))}
      </ul>
      <Check label="Show as stars on the map" checked={showOnMap} onChange={setShowOnMap} />
      {visited.length > 0 && <FieldRows visited={visited} />}
    </>
  )
}
