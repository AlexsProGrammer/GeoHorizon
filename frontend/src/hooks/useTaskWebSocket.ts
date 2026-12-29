import { useEffect } from 'react'
import { useMapStore, type SearchMode } from '../store/useMapStore'
import { fetchJob } from '../services/api'
import { trackJob } from '../services/jobTracker'

/** Follow the jobs of all modes, also of those that are not shown. */
export function useTaskWebSocket() {
  useFollow('point')
  useFollow('area')
  useFollow('sight')
}

function useFollow(mode: SearchMode) {
  const taskId = useMapStore((s) => s.runs[mode].taskId)

  useEffect(() => {
    if (!taskId) return
    // Same address as the page, so the dev proxy forwards it from any device.
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const { applyJob, loseJob, setConnected } = useMapStore.getState()
    return trackJob(
      {
        url: `${protocol}//${location.host}/api/ws/progress/${taskId}`,
        openSocket: (url) => new WebSocket(url),
        fetchJob: () => fetchJob(taskId),
      },
      {
        onRecord: applyJob,
        onLost: (message) => loseJob(taskId, message),
        onConnection: (connected) => setConnected(taskId, connected),
      },
    )
  }, [taskId])
}
