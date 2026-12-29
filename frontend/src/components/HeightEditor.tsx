import { useState } from 'react'
import { useDataStore, type Obstacle } from '../store/useDataStore'
import { buttonClass } from './ResultsPanel'

function Editor({ obstacle }: { obstacle: Obstacle }) {
  const { edit, saveHeight } = useDataStore.getState()
  const error = useDataStore((s) => s.error)
  const [text, setText] = useState(obstacle.height === null ? '' : String(obstacle.height))
  const height = Number(text)
  const valid = height >= 1 && height <= 400

  return (
    <form
      aria-label="Height of an obstacle"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) void saveHeight(height)
      }}
      className="absolute left-1/2 top-1/2 z-20 flex w-64 -translate-x-1/2 -translate-y-1/2 flex-col gap-2 rounded-lg border border-zinc-300 bg-white p-3 text-xs shadow-lg"
    >
      <h2 className="text-sm font-semibold text-zinc-800">
        {obstacle.kind === 'forest' ? 'Vegetation' : 'Building'}
      </h2>
      <label className="flex items-center justify-between gap-2">
        Height in metres
        <input type="number" min={1} max={400} step={0.5} value={text} autoFocus
          onChange={(e) => setText(e.target.value)}
          className="w-20 rounded border border-zinc-300 px-1.5 py-1" />
      </label>
      <p className="text-zinc-500">
        {obstacle.byHand
          ? 'Entered by hand.'
          : obstacle.height === null
            ? 'No height is known.'
            : 'From OpenStreetMap.'}{' '}
        Where a surface model is imported, its measured height counts instead.
      </p>
      {error && <p className="text-red-700">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={!valid} className={`${buttonClass} disabled:opacity-40`}>
          Save
        </button>
        {obstacle.byHand && (
          <button type="button" className={buttonClass} onClick={() => void saveHeight(null)}>
            Remove
          </button>
        )}
        <button type="button" className={buttonClass} onClick={() => edit(null)}>
          Cancel
        </button>
      </div>
    </form>
  )
}

export default function HeightEditor() {
  const obstacle = useDataStore((s) => s.editing)
  return obstacle && <Editor key={`${obstacle.osmType}${obstacle.osmId}`} obstacle={obstacle} />
}
