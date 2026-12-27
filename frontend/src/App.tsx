import { useState } from 'react'
import { Menu } from 'lucide-react'
import Sidebar from './components/Sidebar'
import MapView from './components/MapView'
import ProgressBar from './components/ProgressBar'
import ResultNotices from './components/ResultNotices'
import { useTaskWebSocket } from './hooks/useTaskWebSocket'

export default function App() {
  useTaskWebSocket()
  // Only narrow screens can close the sidebar.
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className="flex h-dvh w-screen overflow-hidden bg-zinc-100 text-zinc-900">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <main className="relative min-w-0 flex-1">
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
      </main>
    </div>
  )
}
