import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import type { Workspace } from '@shared/workspace'
import { api } from '../../api'

function countIn(text: string, find: string): number {
  if (!find) return 0
  let n = 0
  for (let i = text.indexOf(find); i >= 0; i = text.indexOf(find, i + find.length)) n++
  return n
}

/**
 * Ctrl+F in the prompt panel: find in the prompt boxes, replace one or all. On the scene page it
 * can also replace in every scene prompt of the preset.
 */
export function FindBar(props: {
  ws: Workspace
  update: (fn: (ws: Workspace) => Workspace) => void
  /** The prompt boxes to search, in order. */
  root: () => HTMLElement | null
  scenePresetId?: number
  onClose: () => void
}): React.JSX.Element {
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [scenesToo, setScenesToo] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const last = useRef<{ box: number; at: number } | null>(null)

  useEffect(() => input.current?.focus(), [])

  const total = props.ws.blocks.reduce((n, b) => n + countIn(b.text, find), 0) + countIn(props.ws.negativePrompt, find)
  const boxes = (): HTMLTextAreaElement[] => [...(props.root()?.querySelectorAll<HTMLTextAreaElement>('.pe-input') ?? [])]

  /** Selects the next match after the last one (wrapping around). */
  const next = (): void => {
    if (!find) return
    const list = boxes()
    if (!list.length) return
    const start = last.current ?? { box: 0, at: -1 }
    for (let k = 0; k <= list.length; k++) {
      const bi = (start.box + k) % list.length
      const el = list[bi]!
      const from = k === 0 ? start.at + 1 : 0
      const at = el.value.indexOf(find, from)
      if (at >= 0) {
        last.current = { box: bi, at }
        el.focus()
        el.setSelectionRange(at, at + find.length)
        el.scrollIntoView({ block: 'nearest' })
        // Keep typing in the find box.
        input.current?.focus()
        return
      }
    }
    setMsg('찾는 글자가 없습니다')
  }

  const replaceOne = (): void => {
    const list = boxes()
    const cur = last.current && list[last.current.box]
    if (cur && cur.value.substr(last.current!.at, find.length) === find) {
      cur.focus()
      cur.setSelectionRange(last.current!.at, last.current!.at + find.length)
      document.execCommand('insertText', false, replace)
      last.current = { box: last.current!.box, at: last.current!.at + replace.length - 1 }
    }
    next()
  }

  const replaceAll = async (): Promise<void> => {
    if (!find) return
    const n = total
    props.update((w) => ({
      ...w,
      blocks: w.blocks.map((b) => ({ ...b, text: b.text.split(find).join(replace) })),
      negativePrompt: w.negativePrompt.split(find).join(replace)
    }))
    let sceneCount = 0
    if (scenesToo && props.scenePresetId !== undefined) {
      try {
        sceneCount = (await api.replaceInScenes(props.scenePresetId, find, replace)).count
      } catch (e) {
        return setMsg((e as Error).message)
      }
    }
    setMsg(`${n}곳 바꿈${scenesToo && props.scenePresetId !== undefined ? ` · 씬에서 ${sceneCount}곳` : ''}`)
  }

  return (
    <div
      className="find-bar"
      onKeyDown={(e) => {
        if (e.key === 'Escape') props.onClose()
        if (e.key === 'Enter') {
          e.preventDefault()
          next()
        }
      }}
    >
      <div className="row">
        <input {...help('find.find')} ref={input} value={find} placeholder="찾기" onChange={(e) => (setFind(e.target.value), setMsg(null), (last.current = null))} />
        <span className="muted find-count">{find ? `${total}곳` : ''}</span>
        <button {...help('find.next')} className="ghost small-btn" onClick={next} disabled={!find}>
          다음
        </button>
        <button className="icon" onClick={props.onClose} aria-label="닫기">
          ×
        </button>
      </div>
      <div className="row">
        <input {...help('find.replace')} value={replace} placeholder="바꿀 글자" onChange={(e) => setReplace(e.target.value)} />
        <button {...help('find.replace')} className="ghost small-btn" onClick={replaceOne} disabled={!find}>
          바꾸기
        </button>
        <button {...help('find.all')} className="ghost small-btn" onClick={() => void replaceAll()} disabled={!find}>
          모두 바꾸기
        </button>
      </div>
      {props.scenePresetId !== undefined && (
        <label {...help('find.scenes')} className="check">
          <input type="checkbox" checked={scenesToo} onChange={(e) => setScenesToo(e.target.checked)} />
          <span>"모두 바꾸기"를 이 프리셋의 모든 씬 프롬프트·네거티브에도</span>
        </label>
      )}
      {msg && <small className="muted">{msg}</small>}
    </div>
  )
}
