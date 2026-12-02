import { useCallback, useEffect, useRef, useState } from 'react'
import { DEFAULT_WORKSPACE, type Workspace } from '@shared/workspace'
import { api, onCoreEvent } from '../api'

/**
 * Loads a workspace and saves edits half a second after typing stops. When `key` changes
 * (another scene preset is opened), an unsaved edit is written to the old key first.
 */
export function useWorkspace(key: string | null): {
  ws: Workspace
  loaded: boolean
  update: (fn: (ws: Workspace) => Workspace) => void
  reload: () => void
} {
  const [state, setState] = useState<{ key: string | null; ws: Workspace }>({ key: null, ws: DEFAULT_WORKSPACE })
  const pending = useRef<{ key: string; ws: Workspace } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const current = useRef<{ key: string | null; ws: Workspace }>(state)

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const p = pending.current
    pending.current = null
    if (p) void api.saveWorkspace(p.key, p.ws)
  }, [])

  const requested = useRef<string | null>(null)
  const load = useCallback(
    (k: string | null) => {
      flush()
      requested.current = k
      if (k === null) {
        current.current = { key: null, ws: DEFAULT_WORKSPACE }
        setState(current.current)
        return
      }
      void api.workspace(k).then((ws) => {
        // A newer request (another preset opened meanwhile) wins.
        if (requested.current !== k) return
        current.current = { key: k, ws }
        setState(current.current)
      })
    },
    [flush]
  )

  useEffect(() => {
    load(key)
  }, [key, load])

  // Saved from somewhere else: take the new version unless this editor has unsaved edits.
  useEffect(
    () =>
      onCoreEvent((e) => {
        if (e.type !== 'workspace' || e.key !== current.current.key || pending.current) return
        const k = e.key
        void api.workspace(k).then((ws) => {
          if (current.current.key !== k || pending.current) return
          if (JSON.stringify(ws) === JSON.stringify(current.current.ws)) return
          current.current = { key: k, ws }
          setState(current.current)
        })
      }),
    []
  )

  useEffect(() => {
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [flush])

  const update = useCallback((fn: (ws: Workspace) => Workspace) => {
    const k = current.current.key
    if (!k) return
    const next = { key: k, ws: fn(current.current.ws) }
    current.current = next
    setState(next)
    pending.current = { key: k, ws: next.ws }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      const p = pending.current
      pending.current = null
      if (p) void api.saveWorkspace(p.key, p.ws)
    }, 500)
  }, [])

  return {
    ws: state.ws,
    loaded: state.key !== null && state.key === key,
    update,
    reload: () => load(key)
  }
}
