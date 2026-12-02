import type { QueueJob } from './api'

/**
 * Progress shown on the tabs ("3/12"). A run starts when the queue gets its first job and ends when
 * nothing is left to do; jobs finished during the run still count, so the total does not shrink.
 */

const waiting = (j: QueueJob): boolean => j.status === 'pending' || j.status === 'running'

/** First job id of the current run: kept while work is left, null when the queue is idle. */
export function runStart(jobs: QueueJob[], start: number | null): number | null {
  const left = jobs.filter(waiting)
  if (!left.length) return null
  return start ?? Math.min(...left.map((j) => j.id))
}

/** Images made / to make in this run, or null when this kind of job has nothing left. */
export function runProgress(jobs: QueueJob[], start: number | null, scenes: boolean): { done: number; total: number } | null {
  if (start === null) return null
  const mine = jobs.filter((j) => j.id >= start && (j.sceneId !== undefined) === scenes)
  if (!mine.some(waiting)) return null
  // Failed and cancelled jobs will not make the rest of their images.
  return mine.reduce((n, j) => ({ done: n.done + j.done, total: n.total + (waiting(j) || j.status === 'done' ? j.total : j.done) }), { done: 0, total: 0 })
}
