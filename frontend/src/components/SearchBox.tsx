import { useState } from 'react'
import { Search } from 'lucide-react'
import { useMapStore } from '../store/useMapStore'
import { parseCoordinates } from '../services/coordinates'

/** Go to typed coordinates; in "One place" they become the position. */
export default function SearchBox() {
  const [text, setText] = useState('')

  function search() {
    const state = useMapStore.getState()
    const at = parseCoordinates(text)
    if (!at) {
      state.showNotice('Not a position. Try “47.96, 12.59” or a map link.')
      return
    }
    state.showNotice(null)
    if (state.searchMode === 'point') state.placeObserver(...at)
    state.focusOn(at)
  }

  return (
    <form role="search" onSubmit={(e) => (e.preventDefault(), search())}
      className="pointer-events-auto flex items-center gap-1 rounded-lg border border-zinc-300 bg-white/95 pl-2 shadow-lg">
      <Search size={14} className="shrink-0 text-zinc-500" />
      <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Go to coordinates"
        placeholder="Coordinates or map link" enterKeyHint="go"
        className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm text-zinc-800 outline-none max-md:h-11" />
    </form>
  )
}
