import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { isImporting, useDataStore } from '../store/useDataStore'
import { useMapStore } from '../store/useMapStore'
import type { ImportFile, ImportOptions, ImportedDataset } from '../services/api'
import { isRunning } from '../services/jobTracker'
import { warningText } from '../services/warnings'
import { buttonClass } from './ResultsPanel'

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 1e7 ? 1 : 0)} MB`
export const DATA_GUIDE_URL = 'https://github.com/AlexsProGrammer/GeoHorizon#data-guide'

export function DataGuideLink() {
  return (
    <a href={DATA_GUIDE_URL} target="_blank" rel="noreferrer" className="underline">
      Data guide
    </a>
  )
}

const inputClass = 'rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800'

/** One file of ``data/import`` with its options and the progress of its import. */
function ImportRow({ file }: { file: ImportFile }) {
  const start = useDataStore((s) => s.start)
  const [crs, setCrs] = useState('')
  const [role, setRole] = useState<'' | NonNullable<ImportOptions['role']>>('')
  const job = file.job
  const running = job !== null && isRunning(job.state)

  return (
    <li className="rounded border border-zinc-200 p-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-all font-medium text-zinc-800">{file.name}</span>
        <span className="text-zinc-500">{megabytes(file.size)}</span>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {file.type === 'raster' && (
          <>
            <input
              value={crs}
              onChange={(e) => setCrs(e.target.value)}
              placeholder="CRS (if missing)"
              aria-label={`Coordinate system of ${file.name}, for example EPSG:25832`}
              className={`${inputClass} w-28`}
            />
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as typeof role)}
              aria-label={`Role of ${file.name}`}
              className={inputClass}
            >
              <option value="">Role: automatic</option>
              <option value="detail">Detail</option>
              <option value="far">Far</option>
              <option value="surface">Surface (DOM)</option>
            </select>
          </>
        )}
        <button
          disabled={running}
          onClick={() =>
            void start({
              filename: file.name,
              ...(crs.trim() && { crs: crs.trim() }),
              ...(role && { role }),
            })
          }
          className={`${buttonClass} ml-auto disabled:opacity-40`}
        >
          {job?.state === 'SUCCESS' ? 'Import again' : 'Import'}
        </button>
      </div>
      {running && (
        <div className="mt-1">
          <p className="text-zinc-600">
            {job.state === 'QUEUED' && job.worker_available === false
              ? 'The import service is not running'
              : job.step}
          </p>
          <progress value={job.progress} max={100} className="h-1.5 w-full accent-emerald-600" />
        </div>
      )}
      {job?.state === 'SUCCESS' && <p className="mt-1 text-emerald-700">Imported.</p>}
      {job?.state === 'FAILURE' && <p className="mt-1 break-words text-red-700">{job.error}</p>}
    </li>
  )
}

export function ImportList() {
  const files = useDataStore((s) => s.files)
  const error = useDataStore((s) => s.error)
  const refresh = useDataStore((s) => s.refresh)
  const preparing = useDataStore((s) => s.preparing)
  const importing = isImporting(files)

  return (
    <div className="flex flex-col gap-1.5 text-xs">
      {error && <p className="text-red-700">{error}</p>}
      {files.length ? (
        <ul className="flex flex-col gap-1.5">
          {files.map((file) => (
            <ImportRow key={file.name} file={file} />
          ))}
        </ul>
      ) : (
        <p className="text-zinc-500">No files in data/import.</p>
      )}
      {preparing && isRunning(preparing.state) && (
        <div role="status">
          <p className="text-zinc-600">
            {preparing.state === 'QUEUED' ? 'Preparing the data for faster results' : preparing.step}
          </p>
          <progress value={preparing.progress} max={100} className="h-1.5 w-full accent-emerald-600" />
        </div>
      )}
      {preparing?.state === 'FAILURE' && (
        <p className="break-words text-amber-700">
          Preparing failed, so calculations are slower: {preparing.error}
        </p>
      )}
      <button onClick={() => void refresh()} className={`${buttonClass} self-start`}>
        {importing ? 'Importing…' : 'Look for new files'}
      </button>
    </div>
  )
}

function datasetDetails(d: ImportedDataset): string {
  const objects = Object.values(d.stats?.counts ?? {}).reduce((sum, n) => sum + n, 0)
  return [
    new Date(d.imported_at).toLocaleDateString(),
    d.size_bytes === null ? null : megabytes(d.size_bytes),
    d.kind === 'obstacles' ? null : `${d.cell_size_m?.toFixed(0)} m cells, ${d.role}`,
    d.kind === 'obstacles' ? `${objects.toLocaleString()} objects` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** An imported file, with the button that removes it. */
function DatasetRow({ dataset }: { dataset: ImportedDataset }) {
  const remove = useDataStore((s) => s.remove)
  const importing = useDataStore((s) => isImporting(s.files))
  const { filename, size_bytes: size } = dataset

  function confirmRemove() {
    const named = size === null ? filename : `${filename} (${megabytes(size)})`
    const kept = 'The file in data/import stays.'
    if (window.confirm(`Delete the imported data of ${named}?\n${kept}`)) void remove(filename)
  }

  return (
    <li className="flex items-start gap-2">
      <span className="min-w-0 flex-1">
        <span className="break-all font-medium text-zinc-800">{filename}</span>
        <span className="block text-zinc-500">{datasetDetails(dataset)}</span>
      </span>
      <button
        onClick={confirmRemove}
        disabled={importing}
        aria-label={`Delete ${filename}`}
        title={importing ? 'Wait until the import is finished' : 'Delete'}
        className="rounded p-1 text-zinc-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 max-md:p-3"
      >
        <Trash2 size={14} />
      </button>
    </li>
  )
}

const LAYER_TOGGLES = [
  ['showElevation', 'Elevation coverage'],
  ['showObstacleCoverage', 'Obstacle coverage'],
  ['showObstacles', 'Forests and buildings (zoom in, click one to set its height)'],
  ['showMeasured', 'Measured heights (surface model)'],
] as const

export default function DataManager() {
  const imported = useDataStore((s) => s.imported)
  const state = useDataStore()
  const horizonKm = useMapStore((s) => s.horizonKm)
  const { refresh } = state

  // What is missing depends on the check distance.
  useEffect(() => void refresh(), [horizonKm, refresh])

  return (
    <div className="flex flex-col gap-3 text-xs">
      <ImportList />
      {state.warnings.length > 0 && (
        <ul className="flex flex-col gap-1 rounded border border-amber-300 bg-amber-50 p-2 text-amber-900">
          {state.warnings.map((warning) => (
            <li key={`${warning.code} ${String(warning.params?.filename)}`}>
              {warningText(warning)} <DataGuideLink />
            </li>
          ))}
        </ul>
      )}
      <div>
        <h3 className="mb-1 font-semibold text-zinc-700">Imported</h3>
        {imported.length ? (
          <ul className="flex flex-col gap-1">
            {imported.map((d) => (
              <DatasetRow key={d.filename} dataset={d} />
            ))}
          </ul>
        ) : (
          <p className="text-zinc-500">Nothing yet.</p>
        )}
      </div>
      <div>
        <h3 className="mb-1 font-semibold text-zinc-700">Map layers</h3>
        {LAYER_TOGGLES.map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 py-0.5 text-zinc-800">
            <input
              type="checkbox"
              checked={state[key]}
              onChange={() => state.toggle(key)}
              className="h-4 w-4 accent-emerald-600"
            />
            {label}
          </label>
        ))}
      </div>
    </div>
  )
}
