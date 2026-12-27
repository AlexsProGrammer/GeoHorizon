/** Follows one job over its WebSocket, with the status endpoint as fallback. */

import { ApiError, type JobRecord, type JobState } from './api'

export const FINAL_STATES: ReadonlySet<JobState> = new Set(['SUCCESS', 'FAILURE', 'CANCELLED'])

export const isRunning = (state: JobState | null) => state === 'QUEUED' || state === 'RUNNING'

const UNKNOWN_JOB_CLOSE = 4404
const POLL_INTERVAL_MS = 1500
const RECONNECT_MIN_MS = 1000
const RECONNECT_MAX_MS = 15_000

export interface TrackerDeps {
  url: string
  openSocket: (url: string) => WebSocket
  fetchJob: () => Promise<JobRecord>
}

export interface TrackerCallbacks {
  onRecord: (record: JobRecord) => void
  onLost: (message: string) => void // the server no longer knows the job
  onConnection: (connected: boolean) => void
}

/** Returns a function that stops following the job. */
export function trackJob(deps: TrackerDeps, callbacks: TrackerCallbacks): () => void {
  let stopped = false
  let socket: WebSocket | null = null
  let reconnect: ReturnType<typeof setTimeout> | undefined
  let poll: ReturnType<typeof setInterval> | undefined
  let delay = RECONNECT_MIN_MS

  function stop() {
    stopped = true
    clearTimeout(reconnect)
    clearInterval(poll)
    poll = undefined
    socket?.close()
    socket = null
  }

  function receive(record: JobRecord) {
    if (stopped) return
    callbacks.onRecord(record)
    if (FINAL_STATES.has(record.state)) stop()
  }

  function lost() {
    if (stopped) return
    stop()
    callbacks.onLost('The server no longer knows this calculation.')
  }

  function startPolling() {
    poll ??= setInterval(async () => {
      try {
        receive(await deps.fetchJob())
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) lost()
        // Otherwise the server is unreachable: keep waiting.
      }
    }, POLL_INTERVAL_MS)
  }

  function connect() {
    socket = deps.openSocket(deps.url)
    socket.onmessage = (event) => {
      let record: JobRecord
      try {
        record = JSON.parse(event.data as string)
      } catch {
        return
      }
      delay = RECONNECT_MIN_MS
      clearInterval(poll)
      poll = undefined
      callbacks.onConnection(true)
      receive(record)
    }
    socket.onclose = (event) => {
      if (stopped) return
      if (event.code === UNKNOWN_JOB_CLOSE) return lost()
      callbacks.onConnection(false)
      startPolling()
      reconnect = setTimeout(connect, delay)
      delay = Math.min(delay * 2, RECONNECT_MAX_MS)
    }
  }

  connect()
  return stop
}
