import { useState, useSyncExternalStore } from 'react'
import { CircleAlert, TriangleAlert, X } from 'lucide-react'
import { api } from '../api'

/**
 * App-wide messages. Short notices ("저장했습니다") are toasts at the bottom centre; errors and
 * warnings are cards at the bottom right that stay until closed (a warning also goes away when its
 * cause does).
 */
export interface Notice {
  id: number
  level: 'error' | 'warning'
  text: string
  /** Warnings are keyed by their cause; errors may carry a key so they are shown only once. */
  key?: string
}

export interface Toast {
  id: number
  text: string
  undo?: () => unknown
}

interface State {
  notices: Notice[]
  toasts: Toast[]
}

const MAX_ERRORS = 4
const MAX_TOASTS = 3

let seq = 0
let state: State = { notices: [], toasts: [] }
const listeners = new Set<() => void>()
const shownKeys = new Set<string>()
/** Warning key → the text the user closed. The same warning stays closed until its text changes. */
const closedWarnings = new Map<string, string>()

function commit(next: State): void {
  state = next
  for (const l of listeners) l()
}

/** Shows an error card. With a key, the same key is shown only once per run. */
export function showError(text: string | null | undefined, key?: string): void {
  if (!text) return
  if (key) {
    if (shownKeys.has(key)) return
    shownKeys.add(key)
  }
  const others = state.notices.filter((n) => !(n.level === 'error' && n.text === text))
  const errors = others.filter((n) => n.level === 'error')
  const drop = new Set(errors.slice(0, Math.max(0, errors.length - (MAX_ERRORS - 1))).map((n) => n.id))
  commit({ ...state, notices: [...others.filter((n) => !drop.has(n.id)), { id: ++seq, level: 'error', text }] })
}

/** Turns a keyed warning on (text) or off (null). */
export function setWarning(key: string, text: string | null): void {
  const current = state.notices.find((n) => n.level === 'warning' && n.key === key)
  if (!text) {
    closedWarnings.delete(key)
    if (current) commit({ ...state, notices: state.notices.filter((n) => n !== current) })
    return
  }
  if (closedWarnings.get(key) === text || current?.text === text) return
  const rest = state.notices.filter((n) => n !== current)
  commit({ ...state, notices: [...rest, { id: ++seq, level: 'warning', text, key }] })
}

export function dismissNotice(id: number): void {
  const n = state.notices.find((x) => x.id === id)
  if (!n) return
  if (n.level === 'warning' && n.key) closedWarnings.set(n.key, n.text)
  commit({ ...state, notices: state.notices.filter((x) => x.id !== id) })
}

export function dismissAllErrors(): void {
  commit({ ...state, notices: state.notices.filter((n) => n.level !== 'error') })
}

/** A short message at the bottom centre. With `undo`, it shows a 되돌리기 button and stays longer. */
export function toast(text: string, opts: { undo?: () => unknown; ms?: number } = {}): void {
  const id = ++seq
  const t: Toast = { id, text, ...(opts.undo ? { undo: opts.undo } : {}) }
  commit({ ...state, toasts: [...state.toasts.slice(-(MAX_TOASTS - 1)), t] })
  setTimeout(() => removeToast(id), opts.ms ?? (opts.undo ? 8000 : 3000))
}

function removeToast(id: number): void {
  if (state.toasts.some((t) => t.id === id)) commit({ ...state, toasts: state.toasts.filter((t) => t.id !== id) })
}

/** Toast after a delete; `undo` is the batch the server returned (missing for folders). */
export function trashToast(text: string, undo?: string): void {
  toast(text, undo ? { undo: () => api.undoTrash(undo) } : {})
}

/** Reports a failed promise as an error card. */
export const failNotice = (e: unknown): void => showError(e instanceof Error ? e.message : String(e))

function useNotices(): State {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state
  )
}

/**
 * NovelAI errors read "생성 실패 (401) · 할 일 [서버 메시지]". The card shows the first part as the
 * title, the advice below it, and the server message behind "자세히".
 */
export function splitError(text: string): { title: string; body: string; detail: string } {
  const m = /^(.*?)(?: · (.*?))?(?: \[(.*)\])?$/s.exec(text)
  return { title: m?.[1] ?? text, body: m?.[2] ?? '', detail: m?.[3] ?? '' }
}

function NoticeCard({ n }: { n: Notice }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const { title, body, detail } = splitError(n.text)
  const Icon = n.level === 'error' ? CircleAlert : TriangleAlert
  return (
    <div className={`notice-card ${n.level}`} role={n.level === 'error' ? 'alert' : 'status'}>
      <Icon size={16} className="notice-icon" aria-hidden />
      <div className="notice-text">
        <strong>{title}</strong>
        {body && <p>{body}</p>}
        {detail && (
          <>
            <button className="link" onClick={() => setOpen((o) => !o)}>
              {open ? '접기' : '자세히'}
            </button>
            {open && <pre>{detail}</pre>}
          </>
        )}
      </div>
      <button className="icon notice-close" onClick={() => dismissNotice(n.id)} aria-label="닫기" title="닫기">
        <X size={14} />
      </button>
    </div>
  )
}

/** Mounted once in App. */
export function NoticeHost(): React.JSX.Element {
  const { notices, toasts } = useNotices()
  const errorCount = notices.filter((n) => n.level === 'error').length
  return (
    <>
      {toasts.length > 0 && (
        <div className="toasts" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className="toast">
              <span>{t.text}</span>
              {t.undo && (
                <button
                  className="link"
                  onClick={() => {
                    removeToast(t.id)
                    void Promise.resolve(t.undo?.()).catch(failNotice)
                  }}
                >
                  되돌리기
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {notices.length > 0 && (
        <div className="notice-stack">
          {errorCount > 1 && (
            <button className="link notice-clear" onClick={dismissAllErrors}>
              오류 모두 닫기
            </button>
          )}
          {notices.map((n) => (
            <NoticeCard key={n.id} n={n} />
          ))}
        </div>
      )}
    </>
  )
}
