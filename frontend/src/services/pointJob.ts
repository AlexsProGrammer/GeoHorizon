/** Calculate one point and wait for it, apart from what the app is showing. */

import { cancelJob, fetchJob, fetchResult, startPointView, type PointRequest, type PointView } from './api'

const POLL_MS = 500

export async function runPoint(request: PointRequest, signal?: AbortSignal): Promise<PointView> {
  const { task_id } = await startPointView(request)
  for (;;) {
    if (signal?.aborted) {
      await cancelJob(task_id).catch(() => {})
      throw new Error('Cancelled')
    }
    const job = await fetchJob(task_id)
    if (job.state === 'SUCCESS') return (await fetchResult(task_id)) as PointView
    if (job.state === 'FAILURE' || job.state === 'CANCELLED') {
      throw new Error(job.error ?? 'The calculation was cancelled.')
    }
    if (job.worker_available === false) throw new Error('The calculation service is not running.')
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
}
