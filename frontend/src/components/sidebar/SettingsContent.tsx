import { MapPin } from 'lucide-react'
import { currentRun, useMapStore } from '../../store/useMapStore'
import DataManager from '../DataManager'
import Legend from '../Legend'
import SharePanel from '../SharePanel'
import AdvancedSettings from './AdvancedSettings'
import { Group } from './controls'
import DirectionSection from './DirectionSection'
import PhoneControls from './PhoneControls'
import SightSection from './SightSection'
import GoalSection from './GoalSection'
import ModeTabs from './ModeTabs'

/** Everything between the title and the Calculate button. */
export default function SettingsContent() {
  const hasResult = useMapStore((s) => currentRun(s).result !== null)
  const observer = useMapStore((s) => (s.searchMode === 'point' ? s.observer : null))
  const sight = useMapStore((s) => s.searchMode === 'sight')

  return (
    <div className="flex flex-col gap-4">
      <ModeTabs />
      <PhoneControls />
      {sight ? (
        <SightSection />
      ) : (
        <>
          <GoalSection />
          <DirectionSection />
        </>
      )}
      {observer && (
        <p className="flex items-center gap-1.5 text-sm text-zinc-600">
          <MapPin size={16} className="text-zinc-500" />
          {observer[1].toFixed(5)}, {observer[0].toFixed(5)}
        </p>
      )}
      <AdvancedSettings />
      {hasResult && !sight && <Legend />}
      <Group title="Share and favourites">
        <SharePanel />
      </Group>
      <Group title="Data">
        <DataManager />
      </Group>
    </div>
  )
}
