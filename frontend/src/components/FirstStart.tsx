import { useMapStore } from '../store/useMapStore'
import { DataGuideLink, ImportList } from './DataManager'

/** Shown on the map while there is no elevation data to calculate with. */
export default function FirstStart() {
  const empty = useMapStore((s) => s.datasetsLoaded && !s.datasets.length)
  if (!empty) return null

  return (
    <div className="absolute inset-x-3 top-16 z-20 mx-auto max-h-[80%] max-w-md overflow-y-auto rounded-lg border border-zinc-300 bg-white p-4 shadow-xl">
      <h2 className="text-base font-bold text-zinc-800">Add your data</h2>
      <ol className="my-2 list-decimal space-y-1 pl-4 text-xs text-zinc-700">
        <li>
          Put an elevation file (<b>.tif</b> or <b>.vrt</b>) into <b>data/import</b>. This is
          required.
        </li>
        <li>
          Add an OpenStreetMap extract (<b>.pbf</b>) of the same region, for forests, buildings,
          paths and water. Without it, trees are not considered.
        </li>
        <li>
          For distant mountains, add a coarse elevation file that reaches 100 km around (“far
          terrain”).
        </li>
        <li>Import the files below. Large ones take several minutes.</li>
      </ol>
      <p className="mb-2 text-xs text-zinc-600">
        Where to get them: <DataGuideLink />
      </p>
      <ImportList />
    </div>
  )
}
