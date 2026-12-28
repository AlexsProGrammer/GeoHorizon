import { MapPin } from 'lucide-react'
import { currentRun, useMapStore } from '../../store/useMapStore'
import DataManager from '../DataManager'
import Legend from '../Legend'
import SharePanel from '../SharePanel'
import AdvancedSettings from './AdvancedSettings'
import { Group } from './controls'
import DirectionSection from './DirectionSection'
import GoalSection from './GoalSection'
import ModeTabs from './ModeTabs'

/** Everything between the title and the Calculate button. */
export default function SettingsContent() {
  const hasResult = useMapStore((s) => currentRun(s).result !== null)
  const observer = useMapStore((s) => (s.searchMode === 'point' ? s.observer : null))

  return (
    <div className="flex flex-col gap-4">
      <ModeTabs />
      <GoalSection />
      <DirectionSection />
      {observer && (
        <p className="flex items-center gap-1.5 text-sm text-zinc-600">
          <MapPin size={16} className="text-zinc-500" />
          {observer[1].toFixed(5)}, {observer[0].toFixed(5)}
        </p>
      )}
      <AdvancedSettings />
      {hasResult && <Legend />}
      <Group title="Share and favourites">
        <SharePanel />
      </Group>
      <Group title="Data">
        <DataManager />
      </Group>
    </div>
  )
}
