import { useMapStore, viewOfCone } from '../store/useMapStore'
import { useShallow } from 'zustand/react/shallow'
import type { PointView } from '../services/api'
import { answerOf, farthestPoint } from '../services/answer'
import { destinationPoint } from '../services/geometry'
import { QUALITY, qualityOfScore } from '../services/quality'
import PeakList from './PeakList'

/** The answer in words: how good the place is, and what is in the way. */
export default function AnswerHeader({ result }: { result: PointView }) {
  const view = useMapStore(useShallow(viewOfCone))
  const goal = useMapStore((s) => s.goal)
  const groundError = useMapStore((s) => s.groundError)
  const answer = answerOf(result, view, goal)
  const farthest = farthestPoint(result, view)

  const flyToFarthest = () => {
    if (!farthest) return
    const [lng, lat] = result.observer
    useMapStore.getState().focusOn(
      destinationPoint(lng, lat, farthest.km * 1000, farthest.azimuth))
  }

  const facts: [string, string][] = [
    ['Visible ground', answer.visible],
    ['Farthest point', answer.farthest],
    ['Widest open section', answer.widest],
    ['Data checked', answer.checked],
  ]

  return (
    <section aria-label="Answer" className="mb-2 text-xs text-zinc-700">
      <div className="flex flex-wrap items-baseline gap-x-2 md:pr-8">
        <span className="h-2.5 w-2.5 self-center rounded-full"
          style={{ backgroundColor: QUALITY[qualityOfScore(answer.score)].color }} />
        <h2 className="text-base font-semibold text-zinc-900">{answer.verdict}</h2>
        <span className="ml-auto text-base font-semibold text-zinc-900">{answer.value}</span>
      </div>
      {answer.reason && <p className="text-amber-700">{answer.reason}</p>}
      <p>{answer.sections}</p>
      <p>{answer.obstacle}</p>
      {answer.assumption && <p className="text-amber-700">{answer.assumption}</p>}
      <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-zinc-500">{label}</dt>
            <dd className="font-semibold text-zinc-800">
              {label === 'Farthest point' && farthest ? (
                <button onClick={flyToFarthest} title="Show on the map"
                  className="underline decoration-dotted">
                  {value}
                </button>
              ) : value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-1 text-zinc-500">{answer.relief}.</p>
      <PeakList key={result.observer.join()} result={result} />
      {groundError && (
        <p className="font-semibold text-red-600">
          The visible ground could not be loaded ({groundError}). Calculate again.
        </p>
      )}
    </section>
  )
}
