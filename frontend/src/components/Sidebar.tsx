import NightSwitch from './sidebar/NightSwitch'
import CalculateBar from './sidebar/CalculateBar'
import ResetButton from './sidebar/ResetButton'
import SettingsContent from './sidebar/SettingsContent'

/** The settings on wide screens; phones have the bottom sheet. */
export default function Sidebar() {
  return (
    <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-200 bg-white">
      <div className="flex shrink-0 items-center justify-between px-4 pt-3 pb-2">
        <h1 className="text-2xl font-bold text-zinc-800">GeoHorizon</h1>
        <NightSwitch />
        <ResetButton />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <SettingsContent />
      </div>
      <CalculateBar />
    </aside>
  )
}
