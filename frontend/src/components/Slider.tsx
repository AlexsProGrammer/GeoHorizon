import { useState } from 'react'

interface Props {
  label: string
  value: number
  unit: string
  min: number
  max: number
  step: number
  help?: string
  suffix?: string // shown after the value
  onChange: (value: number) => void
}

/** A slider with a number input for exact values. */
export default function Slider({ label, value, unit, min, max, step, help, suffix, onChange }: Props) {
  // What is being typed; applied while valid, clamped when the input is left.
  const [draft, setDraft] = useState<string | null>(null)

  function commit() {
    const number = Number(draft)
    if (draft !== null && draft.trim() && Number.isFinite(number)) {
      onChange(Math.min(max, Math.max(min, number)))
    }
    setDraft(null)
  }

  return (
    <section>
      <div className="mb-1 flex items-center justify-between gap-2 text-sm font-semibold text-zinc-700">
        <span>{label}</span>
        <span className="flex items-center gap-1 font-normal text-zinc-500">
          <input
            type="number"
            aria-label={`${label} (${unit})`}
            value={draft ?? value}
            min={min}
            max={max}
            step={step}
            onChange={(e) => {
              setDraft(e.target.value)
              const number = Number(e.target.value)
              if (e.target.value && number >= min && number <= max) onChange(number)
            }}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && commit()}
            className="w-20 rounded border border-zinc-300 bg-white px-1.5 py-0.5 text-right text-sm text-zinc-800"
          />
          <span className={suffix ? 'w-8' : 'w-6'}>
            {unit} {suffix}
          </span>
        </span>
      </div>
      <input
        type="range"
        aria-label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-emerald-600"
      />
      {help && <p className="text-xs text-zinc-500">{help}</p>}
    </section>
  )
}
