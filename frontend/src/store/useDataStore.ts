/** Files waiting for import and the imported datasets. */

import { create } from 'zustand'
import {
  deleteDataset,
  fetchImportedDatasets,
  scanImports,
  startImport,
  type ImportFile,
  type ImportOptions,
  type ImportedDataset,
  type JobRecord,
  type Warning,
} from '../services/api'
import { isRunning } from '../services/jobTracker'
import { useMapStore } from './useMapStore'

export interface DataState {
  files: ImportFile[]
  imported: ImportedDataset[]
  /** What is missing for the current check distance. */
  warnings: Warning[]
  /** The latest preparation of the imported data. */
  preparing: JobRecord | null
  error: string | null
  showElevation: boolean
  showObstacleCoverage: boolean
  showObstacles: boolean
  toggle: (layer: 'showElevation' | 'showObstacleCoverage' | 'showObstacles') => void
  refresh: () => Promise<void>
  start: (options: ImportOptions) => Promise<void>
  remove: (filename: string) => Promise<void>
}

export const isImporting = (files: ImportFile[]) =>
  files.some((file) => file.job && isRunning(file.job.state))

/** Whether the server is still working on the data. */
export const isBusy = ({ files, preparing }: Pick<DataState, 'files' | 'preparing'>) =>
  isImporting(files) || (preparing !== null && isRunning(preparing.state))

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const useDataStore = create<DataState>((set, get) => ({
  files: [],
  imported: [],
  warnings: [],
  preparing: null,
  error: null,
  showElevation: false,
  showObstacleCoverage: false,
  showObstacles: false,

  toggle: (layer) => set((state) => ({ [layer]: !state[layer] })),

  refresh: async () => {
    try {
      const wasImporting = isImporting(get().files)
      const [scan, data] = await Promise.all([
        scanImports(),
        fetchImportedDatasets(useMapStore.getState().horizonKm),
      ])
      const { files } = scan
      set({
        files,
        preparing: scan.preparing ?? null,
        imported: data.datasets,
        warnings: data.warnings ?? [],
        error: null,
      })
      // A finished import may have added a dataset to calculate with.
      if (wasImporting && !isImporting(files)) await useMapStore.getState().loadDatasets()
    } catch (error) {
      set({ error: `Could not load the data: ${message(error)}` })
    }
  },

  start: async (options) => {
    try {
      await startImport(options)
      set({ error: null })
    } catch (error) {
      set({ error: message(error) })
      return
    }
    await get().refresh()
  },

  remove: async (filename) => {
    let failure: string | null = null
    try {
      await deleteDataset(filename)
    } catch (error) {
      failure = message(error)
    }
    await get().refresh()
    if (failure !== null) set({ error: failure })
    // The deleted file may have been the one to calculate with.
    else await useMapStore.getState().loadDatasets()
  },
}))
