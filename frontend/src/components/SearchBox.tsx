import { useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { useMapStore } from '../store/useMapStore'
import { searchPlaces, type Place } from '../services/api'
import { parseCoordinates } from '../services/coordinates'

const SEARCH_DELAY_MS = 250
const NOT_FOUND = 'No place with this name. Try another, “47.96, 12.59” or a map link.'

/** Go to a place; in "One place" it becomes the position, in "See a target" the target. */
function goTo(at: [number, number], place?: Place) {
  const state = useMapStore.getState()
  state.showNotice(null)
  if (state.searchMode === 'point') state.placeObserver(...at)
  // A peak is always meant as the target, a town only to find the way.
  const peak = place?.kind === 'peak'
  if (state.searchMode === 'sight' && (peak || !state.sightTarget)) {
    const [lng, lat] = at
    state.setSightTarget({ lng, lat, summit: peak, ...(place && { name: place.name }) })
  }
  state.focusOn(at)
}

const describe = ({ kind, ele }: Place) =>
  kind === 'peak' && ele !== null ? `peak, ${Math.round(ele)} m` : kind

/** Search by name, coordinates or map link. */
export default function SearchBox() {
  const [text, setText] = useState('')
  const [found, setFound] = useState<{ text: string; places: Place[] }>({ text: '', places: [] })
  const [open, setOpen] = useState(false)

  const query = text.trim()
  const byName = query.length >= 2 && !parseCoordinates(query)
  // Never offers the matches of an earlier text.
  const places = byName && found.text === query ? found.places : []

  useEffect(() => {
    if (!byName) return
    const abort = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { places } = await searchPlaces(query, abort.signal)
        setFound({ text: query, places })
      } catch {
        // Coordinates still work; Enter reports that nothing was found.
      }
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      abort.abort()
    }
  }, [query, byName])

  function pick(place: Place) {
    setText(place.name)
    setOpen(false)
    goTo([place.lng, place.lat], place)
  }

  async function search() {
    const at = parseCoordinates(query)
    if (at) return goTo(at)
    if (!query) return
    // Enter can be faster than the search while typing.
    const matches = places.length
      ? places
      : await searchPlaces(query).then((r) => r.places, () => [])
    if (matches.length) pick(matches[0])
    else useMapStore.getState().showNotice(NOT_FOUND)
  }

  return (
    <form role="search" onSubmit={(e) => (e.preventDefault(), void search())}
      onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
      className="pointer-events-auto rounded-lg border border-zinc-300 bg-white/95 shadow-lg">
      <div className="flex items-center gap-1 pl-2">
        <Search size={14} className="shrink-0 text-zinc-500" />
        <input value={text} onChange={(e) => (setText(e.target.value), setOpen(true))}
          aria-label="Search for a place or coordinates" placeholder="Place, coordinates or map link"
          enterKeyHint="go"
          className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm text-zinc-800 outline-none max-md:h-11" />
      </div>
      {open && places.length > 0 && (
        <ul aria-label="Places" className="max-h-64 overflow-y-auto border-t border-zinc-200 py-1">
          {places.map((place) => (
            <li key={`${place.lng} ${place.lat} ${place.name}`}>
              <button type="button" onClick={() => pick(place)}
                className="flex w-full items-baseline gap-2 px-2 py-1 text-left text-sm hover:bg-zinc-100 max-md:py-3">
                <span className="min-w-0 flex-1 truncate text-zinc-800">{place.name}</span>
                <span className="text-xs text-zinc-500">{describe(place)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </form>
  )
}
