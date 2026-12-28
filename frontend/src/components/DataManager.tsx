import { useState } from 'react'
import { isImporting, useDataStore } from '../store/useDataStore'
import type { ImportFile, ImportedDataset } from '../services/api'
import { isRunning } from '../services/jobTracker'
import { buttonClass } from './ResultsPanel'

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(bytes < 1e7 ? 1 : 0)} MB`
const inputClass = 'rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800'

/** One file of ``data/import`` with its options and the progress of its import. */
function ImportRow({ file }: { file: ImportFile }) {
  const start = useDataStore((s) => s.start)
  const [crs, setCrs] = useState('')
  const [role, setRole] = useState<'' | 'detail' | 'far'>('')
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
    d.kind === 'elevation' ? `${d.cell_size_m?.toFixed(0)} m cells, ${d.role}` : null,
    d.kind === 'obstacles' ? `${objects.toLocaleString()} objects` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

const LAYER_TOGGLES = [
  ['showElevation', 'Elevation coverage'],
  ['showObstacleCoverage', 'Obstacle coverage'],
  ['showObstacles', 'Forests and buildings (zoom in)'],
] as const

export default function DataManager() {
  const imported = useDataStore((s) => s.imported)
  const state = useDataStore()

  return (
    <div className="flex flex-col gap-3 text-xs">
      <ImportList />
      <div>
        <h3 className="mb-1 font-semibold text-zinc-700">Imported</h3>
        {imported.length ? (
          <ul className="flex flex-col gap-1">
            {imported.map((d) => (
              <li key={d.filename}>
                <span className="break-all font-medium text-zinc-800">{d.filename}</span>
                <span className="block text-zinc-500">{datasetDetails(d)}</span>
              </li>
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
