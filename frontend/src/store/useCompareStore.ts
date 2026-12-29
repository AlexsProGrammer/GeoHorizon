/** The spots ticked for comparing, and their point views. */

import { create } from 'zustand'
import type { PointRequest, PointView } from '../services/api'
import { MAX_COMPARED } from '../services/compare'
import { runPoint } from '../services/pointJob'
import { buildRequest } from '../services/request'
import { useMapStore } from './useMapStore'

export interface Pick {
  label: string
  lng: number
  lat: number
  pathM?: number | null // known for spots of an area result
}

export interface Loaded {
  result?: PointView
  error?: string
}

export const pickKey = ({ lng, lat }: Pick | { lng: number; lat: number }) =>
  `${lat.toFixed(5)},${lng.toFixed(5)}`

interface CompareState {
  picks: Pick[]
  open: boolean
  /** By the request of the point view. */
  loaded: Record<string, Loaded>
  toggle: (pick: Pick) => void
  clear: () => void
  show: () => void
  close: () => void
}

/** Every spot with the settings and dataset as they are now. */
export function requestFor(pick: Pick): PointRequest | null {
  return buildRequest({
    ...useMapStore.getState(), searchMode: 'point', observer: [pick.lng, pick.lat],
  }) as PointRequest | null
}

export const useCompareStore = create<CompareState>((set, get) => {
  let abort: AbortController | null = null

  return {
    picks: [],
    open: false,
    loaded: {},

    toggle: (pick) => {
      const { picks } = get()
      const rest = picks.filter((p) => pickKey(p) !== pickKey(pick))
      if (rest.length < picks.length) return set({ picks: rest })
      if (picks.length >= MAX_COMPARED) {
        useMapStore.getState().showNotice(
          `At most ${MAX_COMPARED} spots can be compared. Untick one first.`)
        return
      }
      set({ picks: [...picks, pick] })
    },
    clear: () => {
      get().close()
      set({ picks: [] })
    },

    show: () => {
      set({ open: true })
      abort?.abort()
      abort = new AbortController()
      const { signal } = abort
      for (const pick of get().picks) {
        const request = requestFor(pick)
        if (!request) continue
        const key = JSON.stringify(request)
        if (get().loaded[key]?.result) continue
        const put = (value: Loaded) =>
          set((state) => ({ loaded: { ...state.loaded, [key]: value } }))
        put({})
        runPoint(request, signal)
          .then((result) => put({ result }))
          .catch((error: Error) => !signal.aborted && put({ error: error.message }))
      }
    },
    close: () => {
      abort?.abort()
      set({ open: false })
    },
  }
})
