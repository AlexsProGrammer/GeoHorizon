/** The favourites on the server, and those this browser kept before. */

import { create } from 'zustand'
import {
  addServerFavourite, changeFavourite, deleteFavourite, fetchFavourites, type FavouriteChange,
} from '../services/api'
import { notYetCopied, type ServerFavourite } from '../services/favourites'
import { loadFavourites, type Favourite } from '../services/share'

const OFFER_KEY = 'geohorizon.favourites.copied'
const MAP_KEY = 'geohorizon.favourites.onMap'

const read = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Only a preference.
  }
}

interface FavouritesState {
  favourites: ServerFavourite[]
  loaded: boolean
  error: string | null
  offer: Favourite[] // in this browser only, offered to be copied
  showOnMap: boolean
  load: () => Promise<void>
  /** A favourite with the same name is replaced. */
  save: (name: string, view: string) => Promise<void>
  change: (id: number, change: FavouriteChange) => Promise<void>
  remove: (id: number) => Promise<void>
  copyLocal: () => Promise<void>
  dismissOffer: () => void
  setShowOnMap: (shown: boolean) => void
}

const byName = (a: ServerFavourite, b: ServerFavourite) => a.name.localeCompare(b.name) || a.id - b.id

export const useFavouritesStore = create<FavouritesState>((set, get) => {
  const failed = (error: unknown) =>
    set({ error: error instanceof Error ? error.message : String(error) })

  const offerFor = (server: ServerFavourite[]) =>
    read(OFFER_KEY) ? [] : notYetCopied(loadFavourites(localStorage), server)

  const put = (favourite: ServerFavourite) => {
    const favourites = [...get().favourites.filter((f) => f.id !== favourite.id), favourite]
      .sort(byName)
    set({ favourites, error: null, offer: offerFor(favourites) })
  }

  return {
    favourites: [],
    loaded: false,
    error: null,
    offer: [],
    showOnMap: read(MAP_KEY) !== '0',

    load: async () => {
      try {
        const { favourites } = await fetchFavourites()
        set({ favourites, loaded: true, error: null, offer: offerFor(favourites) })
      } catch (error) {
        failed(error)
      }
    },
    save: async (name, view) => {
      try {
        const same = get().favourites.find((f) => f.name === name)
        put(same ? await changeFavourite(same.id, { view })
          : await addServerFavourite({ name, view }))
      } catch (error) {
        failed(error)
      }
    },
    change: async (id, change) => {
      try {
        put(await changeFavourite(id, change))
      } catch (error) {
        failed(error)
      }
    },
    remove: async (id) => {
      try {
        await deleteFavourite(id)
        set((state) => ({ favourites: state.favourites.filter((f) => f.id !== id), error: null }))
      } catch (error) {
        failed(error)
      }
    },
    // The ones in this browser stay as they are.
    copyLocal: async () => {
      try {
        for (const { name, view } of get().offer) {
          put(await addServerFavourite({ name: name.slice(0, 60), view }))
        }
        get().dismissOffer()
      } catch (error) {
        failed(error)
      }
    },
    dismissOffer: () => {
      write(OFFER_KEY, '1')
      set({ offer: [] })
    },
    setShowOnMap: (showOnMap) => {
      write(MAP_KEY, showOnMap ? '1' : '0')
      set({ showOnMap })
    },
  }
})
