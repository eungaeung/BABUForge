import { help } from '../help/content'
import { useEffect, useState } from 'react'
import type { QueueJob } from '@shared/api'
import { api } from '../api'
import { showError } from './notices'

const STATUS: Record<QueueJob['status'], string> = { pending: '대기', running: '생성 중', done: '완료', cancelled: '취소됨', failed: '실패' }

/** "2분 30초", "1시간 5분". */
export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s >= 3600) return `${Math.floor(s / 3600)}시간 ${Math.floor((s % 3600) / 60)}분`
  if (s >= 60) return `${Math.floor(s / 60)}분 ${s % 60}초`
  return `${s}초`
}

/** Expected time left for the waiting images, from recent image times and the usual gap. */
export function useEta(jobs: QueueJob[]): number | null {
  const [stats, setStats] = useState<{ avgImageMs: number | null; avgGapMs: number } | null>(null)
  const left = jobs.filter((j) => j.status === 'pending' || j.status === 'running').reduce((n, j) => n + (j.total - j.done), 0)
  const doneCount = jobs.reduce((n, j) => n + j.done, 0)
  useEffect(() => {
    if (!left) return
    void api.queueStats().then(setStats, () => setStats(null))
  }, [left, doneCount])
  if (!left || !stats?.avgImageMs) return null
  return left * stats.avgImageMs + Math.max(0, left - 1) * stats.avgGapMs
}

/** Job list: order, cancel and retry, opened from the status line under the generate button. */
export function QueuePanel({ jobs, onClose }: { jobs: QueueJob[]; onClose: () => void }): React.JSX.Element {
  const setError = showError
  const fail = (e: unknown): void => setError((e as Error).message)
  const eta = useEta(jobs)
  const waiting = jobs.filter((j) => j.status === 'pending')
  return (
    <div className="queue-panel" role="dialog" aria-label="작업 목록">
      <div className="row spread">
        <strong>작업 목록</strong>
        <div className="row">
          {eta !== null && <span className="muted">남은 예상 {durationText(eta)}</span>}
          <button {...help('queue.clear')} className="ghost small-btn" onClick={() => void api.clearQueue().catch(fail)} disabled={!jobs.some((j) => !['pending', 'running'].includes(j.status))}>
            끝난 것 지우기
          </button>
          <button className="icon" onClick={onClose} aria-label="닫기">
            ×
          </button>
        </div>
      </div>
      {jobs.length === 0 && <p className="muted">작업이 없습니다.</p>}
      <div className="queue-list">
        {jobs.map((j) => {
          const wi = waiting.indexOf(j)
          return (
            <div key={j.id} className={`queue-row ${j.status}`}>
              <div className="queue-main">
                <span className="queue-label">{j.label || '생성'}</span>
                <span className="muted">
                  {STATUS[j.status]} · {j.done}/{j.total}장{j.note ? ` · ${j.note}` : ''}
                </span>
                {j.error && <small className="error-text">{j.error}</small>}
              </div>
              <div className="row">
                {j.status === 'pending' && (
                  <>
                    <button className="icon" disabled={wi <= 0} onClick={() => void api.moveJob(j.id, -1).catch(fail)} title="앞으로">
                      ↑
                    </button>
                    <button className="icon" disabled={wi < 0 || wi >= waiting.length - 1} onClick={() => void api.moveJob(j.id, 1).catch(fail)} title="뒤로">
                      ↓
                    </button>
                  </>
                )}
                {(j.status === 'pending' || j.status === 'running') && (
                  <button {...help('queue.cancel')} className="ghost small-btn" onClick={() => void api.cancel(j.id).catch(fail)}>
                    취소
                  </button>
                )}
                {(j.status === 'failed' || j.status === 'cancelled') && j.done < j.total && (
                  <button {...help('queue.retry')} className="ghost small-btn" onClick={() => void api.retryJob(j.id).catch(fail)}>
                    남은 {j.total - j.done}장 다시
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
