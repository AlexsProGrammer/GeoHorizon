import { useEffect } from 'react'
import BottomPanel from './components/BottomPanel'
import BottomSheet from './components/BottomSheet'
import CompareBar from './components/CompareBar'
import FirstStart from './components/FirstStart'
import Sidebar from './components/Sidebar'
import MapView from './components/MapView'
import ProgressBar from './components/ProgressBar'
import ResultNotices from './components/ResultNotices'
import SearchBox from './components/SearchBox'
import { FollowSky } from './hooks/useSky'
import { useIsPhone } from './hooks/useMediaQuery'
import { useTaskWebSocket } from './hooks/useTaskWebSocket'
import { keepResults, restoreResults } from './services/offline'
import { decodeView } from './services/share'
import { isBusy, useDataStore } from './store/useDataStore'
import { useMapStore } from './store/useMapStore'

const IMPORT_POLL_MS = 2000

/** Load the datasets, open the view of a shared link, and follow running imports. */
function useStartup() {
  useEffect(() => {
    let stop = () => {}
    void (async () => {
      await useMapStore.getState().loadDatasets()
      // Without the server, what was calculated last can still be read.
      if (!useMapStore.getState().datasetsLoaded && await restoreResults()) {
        useMapStore.getState().showNotice(
          'No connection to the server. These are your last results; new calculations need it.')
      }
      stop = keepResults()
    })()
    return () => stop()
  }, [])

  useEffect(() => {
    const open = () => {
      const view = decodeView(location.hash)
      if (view) useMapStore.getState().openView(view)
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  const importing = useDataStore(isBusy)
  useEffect(() => {
    void useDataStore.getState().refresh()
    if (!importing) return
    const timer = setInterval(() => void useDataStore.getState().refresh(), IMPORT_POLL_MS)
    return () => clearInterval(timer)
  }, [importing])
}

export default function App() {
  useTaskWebSocket()
  useStartup()
  const night = useMapStore((s) => s.night)
  useEffect(() => void (document.documentElement.dataset.night = night), [night])
  const phone = useIsPhone()

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-zinc-100 text-zinc-900">
      <FollowSky />
      {!phone && <Sidebar />}
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <MapView />
          {/* Left of the compass, and above everything else on the map. */}
          <div className="pointer-events-none absolute left-3 top-3 z-10 flex w-80 max-w-[calc(100%-5rem)] flex-col gap-2">
            <SearchBox />
            <ProgressBar />
            <ResultNotices />
            <CompareBar />
          </div>
          <FirstStart />
        </div>
        {phone ? <BottomSheet /> : <BottomPanel />}
      </main>
    </div>
  )
}
