import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type JobRecord, type JobState } from './api'
import { trackJob } from './jobTracker'

const record = (state: JobState): JobRecord => ({
  id: 'job',
  kind: 'area',
  state,
  progress: 0,
  step: '',
  error: null,
  created_at: 0,
  updated_at: 0,
})

class FakeSocket {
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  close = vi.fn()
  send(state: JobState) {
    this.onmessage?.({ data: JSON.stringify(record(state)) })
  }
}

function start(fetchJob = vi.fn(async () => record('RUNNING'))) {
  const sockets: FakeSocket[] = []
  const callbacks = { onRecord: vi.fn(), onLost: vi.fn(), onConnection: vi.fn() }
  const stop = trackJob(
    {
      url: 'ws://host/api/ws/progress/job',
      openSocket: () => {
        sockets.push(new FakeSocket())
        return sockets[sockets.length - 1] as unknown as WebSocket
      },
      fetchJob,
    },
    callbacks,
  )
  return { sockets, callbacks, fetchJob, stop }
}

describe('trackJob', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('stops at a final state', async () => {
    const { sockets, callbacks, fetchJob } = start()
    sockets[0].send('SUCCESS')
    sockets[0].onclose?.({ code: 1000 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(callbacks.onRecord).toHaveBeenCalledTimes(1)
    expect(sockets).toHaveLength(1)
    expect(fetchJob).not.toHaveBeenCalled()
  })

  it('polls while disconnected and reconnects with a growing delay', async () => {
    const { sockets, callbacks, fetchJob } = start()
    sockets[0].onclose?.({ code: 1006 })
    expect(callbacks.onConnection).toHaveBeenLastCalledWith(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(sockets).toHaveLength(2)
    sockets[1].onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(1999)
    expect(sockets).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(3)
    expect(fetchJob).toHaveBeenCalled()

    sockets[2].send('RUNNING')
    fetchJob.mockClear()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fetchJob).not.toHaveBeenCalled()
  })

  it('reports a job the server does not know', async () => {
    const closed = start()
    closed.sockets[0].onclose?.({ code: 4404 })
    expect(closed.callbacks.onLost).toHaveBeenCalledOnce()

    const polled = start(
      vi.fn(async (): Promise<JobRecord> => {
        throw new ApiError('Unknown task', 404)
      }),
    )
    polled.sockets[0].onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(polled.callbacks.onLost).toHaveBeenCalledOnce()
  })

  it('says nothing after it was stopped', async () => {
    const { sockets, callbacks, stop } = start()
    stop()
    sockets[0].send('SUCCESS')
    sockets[0].onclose?.({ code: 1006 })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(callbacks.onRecord).not.toHaveBeenCalled()
    expect(sockets).toHaveLength(1)
  })
})
