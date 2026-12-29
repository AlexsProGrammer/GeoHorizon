import { angleOf, RAYS, statusOf, STEP_DEG, viewRays, type View } from '../services/skyline'

const HEIGHT = 60
const FILL = { open: '#94a3b8', tight: '#eab308', blocked: '#ef4444', unknown: '#d4d4d8' }
const NAMES = ['N', 'E', 'S', 'W']

/** The full circle of one position, north to north, with the cone marked. */
export default function MiniSkyline({ angle, position, view }: {
  angle: Int16Array
  position: number
  view: View
}) {
  const raw = Array.from(angle.subarray(position * RAYS, (position + 1) * RAYS))
  const degrees = raw.map(angleOf)
  const known = degrees.filter((a) => !Number.isNaN(a))
  const low = Math.min(-2, ...known)
  const high = Math.max(view.target + 3, ...known)
  const y = (a: number) => ((high - a) / (high - low)) * HEIGHT
  const marked = new Set(viewRays(view))

  return (
    <svg viewBox={`0 0 360 ${HEIGHT + 12}`} className="w-full max-w-md" role="img"
      aria-label="Skyline in all directions">
      {raw.map((value, ray) => (
        <g key={ray}>
          {marked.has(ray) && view.fov < 360 && (
            <rect x={ray * STEP_DEG} y={0} width={STEP_DEG + 0.3} height={HEIGHT} fill="#1e78ff" opacity="0.18" />
          )}
          {!Number.isNaN(degrees[ray]) && (
            <rect x={ray * STEP_DEG} y={y(degrees[ray])} width={STEP_DEG + 0.3}
              height={HEIGHT - y(degrees[ray])} fill={FILL[statusOf(value, view.target)]} />
          )}
        </g>
      ))}
      <line x1={0} x2={360} y1={y(view.target)} y2={y(view.target)} stroke="var(--color-blue-700, #1d4ed8)"
        strokeDasharray="6 3" />
      {NAMES.map((name, i) => (
        <text key={name} x={i * 90} y={HEIGHT + 10} fontSize="9" fill="var(--color-zinc-600, #52525b)"
          textAnchor={i ? 'middle' : 'start'}>
          {name}
        </text>
      ))}
    </svg>
  )
}
