/** Files waiting for import and the imported datasets. */

import { create } from 'zustand'
import {
  fetchImportedDatasets,
  scanImports,
  startImport,
  type ImportFile,
  type ImportOptions,
  type ImportedDataset,
} from '../services/api'
import { isRunning } from '../services/jobTracker'
import { useMapStore } from './useMapStore'

export interface DataState {
  files: ImportFile[]
  imported: ImportedDataset[]
  error: string | null
  showElevation: boolean
  showObstacleCoverage: boolean
  showObstacles: boolean
  toggle: (layer: 'showElevation' | 'showObstacleCoverage' | 'showObstacles') => void
  refresh: () => Promise<void>
  start: (options: ImportOptions) => Promise<void>
}

export const isImporting = (files: ImportFile[]) =>
  files.some((file) => file.job && isRunning(file.job.state))

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const useDataStore = create<DataState>((set, get) => ({
  files: [],
  imported: [],
  error: null,
  showElevation: false,
  showObstacleCoverage: false,
  showObstacles: false,

  toggle: (layer) => set((state) => ({ [layer]: !state[layer] })),

  refresh: async () => {
    try {
      const wasImporting = isImporting(get().files)
      const [{ files }, { datasets }] = await Promise.all([scanImports(), fetchImportedDatasets()])
      set({ files, imported: datasets, error: null })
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
}))
