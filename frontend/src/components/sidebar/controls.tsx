import type { ReactNode } from 'react'

export const selectClass = 'rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800'

export const segmentClass = (active: boolean) =>
  `flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors ${
    active ? 'bg-white text-emerald-700 shadow-sm' : 'text-zinc-600 hover:text-zinc-900'
  }`

/** A section that starts closed. */
export function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <details className="rounded-lg border border-zinc-200 p-2">
      <summary className="cursor-pointer text-sm font-semibold text-zinc-700">{title}</summary>
      <div className="mt-2 flex flex-col gap-2 text-xs text-zinc-800">{children}</div>
    </details>
  )
}

export function Check({ label, checked, onChange }: {
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-emerald-600" />
      {label}
    </label>
  )
}
