import { useEffect } from 'react'
import { useMapStore } from '../store/useMapStore'
import { fetchJob } from '../services/api'
import { trackJob } from '../services/jobTracker'

export function useTaskWebSocket() {
  const taskId = useMapStore((s) => s.taskId)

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
      { onRecord: applyJob, onLost: loseJob, onConnection: setConnected },
    )
  }, [taskId])
}
