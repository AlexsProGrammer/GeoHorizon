/** Favourites on the server, shared by every device. */

import type { Seen } from './api'
import type { Favourite } from './share'

export interface ServerFavourite {
  id: number
  name: string
  view: string // as made by ``encodeView``
  lng: number | null
  lat: number | null
  note: string | null
  visited_on: string | null
  seen: Seen | null
  created_at: string
}

/** The favourites of this browser that the server does not have yet. */
export const notYetCopied = (local: Favourite[], server: ServerFavourite[]) =>
  local.filter((f) => !server.some((s) => s.name === f.name && s.view === f.view))

/** What was really seen there, for the field check. */
export function seenText({ seen, visited_on, note }: ServerFavourite): string {
  const what = [seen, visited_on && `(${visited_on})`].filter(Boolean).join(' ')
  return [what, note].filter(Boolean).join(': ')
}
