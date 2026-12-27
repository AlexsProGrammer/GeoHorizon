import { useEffect, useState } from 'react'
import { Menu } from 'lucide-react'
import BottomPanel from './components/BottomPanel'
import FirstStart from './components/FirstStart'
import Sidebar from './components/Sidebar'
import MapView from './components/MapView'
import ProgressBar from './components/ProgressBar'
import ResultNotices from './components/ResultNotices'
import { useTaskWebSocket } from './hooks/useTaskWebSocket'
import { decodeView } from './services/share'
import { isImporting, useDataStore } from './store/useDataStore'
import { useMapStore } from './store/useMapStore'

const IMPORT_POLL_MS = 2000

/** Open the view of a shared link, and follow running imports. */
function useStartup() {
  useEffect(() => {
    const open = () => {
      const view = decodeView(location.hash)
      if (view) useMapStore.getState().openView(view)
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  const importing = useDataStore((s) => isImporting(s.files))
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
  // Only narrow screens can close the sidebar.
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-zinc-100 text-zinc-900">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <MapView />
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Open settings"
            className="absolute left-3 top-3 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/95 shadow-lg md:hidden"
          >
            <Menu size={20} />
          </button>
          <div className="pointer-events-none absolute left-1/2 top-16 z-10 flex w-96 max-w-[94%] -translate-x-1/2 flex-col gap-2 md:top-4">
            <ProgressBar />
            <ResultNotices />
          </div>
          <FirstStart />
        </div>
        <BottomPanel />
      </main>
    </div>
  )
}
