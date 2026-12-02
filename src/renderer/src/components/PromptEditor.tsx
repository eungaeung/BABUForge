import { useEffect, useMemo, useRef, useState } from 'react'
import { highlight, weightColor } from '@shared/prompt-highlight'
import { currentWord, shortCount, TAG_CATEGORY_LABEL, type FragmentSuggestion, type TagSuggestion } from '@shared/prompt-suggest'
import { api } from '../api'
import { stepWeight, tagKeyOf } from '@shared/prompt-edit'
import { isShortcut } from '../shortcuts'
import './prompt-editor.css'

interface Props {
  value: string
  onChange: (value: string) => void
  rows?: number
  placeholder?: string
  ariaLabel?: string
  /** Tag and fragment autocomplete (on by default). */
  suggest?: boolean
  /** Tags used more than once across the prompt; drawn faded. */
  dupes?: Set<string>
}

/** Splits text at commas and line breaks and fades the pieces that are duplicate tags. */
/** Weighted text: its weight colour plus a faint background of the same colour. */
function tint(color: string | undefined): React.CSSProperties | undefined {
  return color ? { color, background: `color-mix(in srgb, ${color} 15%, transparent)`, borderRadius: 3 } : undefined
}

function withDupes(text: string, dupes: Set<string> | undefined, key: number): React.ReactNode {
  if (!dupes?.size) return text
  return text.split(/([,\n])/).map((piece, i) =>
    piece !== ',' && piece !== '\n' && dupes.has(tagKeyOf(piece)) ? (
      <span key={`${key}-${i}`} className="pe-dup" title="다른 칸에도 있는 태그">
        {piece}
      </span>
    ) : (
      piece
    )
  )
}

type Item = { kind: 'tag'; s: TagSuggestion } | { kind: 'fragment'; s: FragmentSuggestion }

interface Popup {
  kind: 'tag' | 'fragment'
  /** Range of the typed query in the text. */
  start: number
  end: number
  items: Item[]
  active: number
  x: number
  y: number
  above: boolean
}

/** Characters typed before tag suggestions appear (fragments show from `<`). */
const MIN_TAG_CHARS = 2

/** Viewport position of a text offset, read from the color layer (it lays out the same text). */
function caretPoint(layer: HTMLElement, offset: number): { x: number; top: number; bottom: number } | null {
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  let left = offset
  let node: Node | null = walker.nextNode()
  while (node) {
    const len = node.textContent?.length ?? 0
    if (left <= len) {
      const range = document.createRange()
      range.setStart(node, left)
      range.setEnd(node, left)
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect()
      return { x: r.left, top: r.top, bottom: r.bottom }
    }
    left -= len
    node = walker.nextNode()
  }
  return null
}

/**
 * Textarea with a color layer behind it. The textarea text is transparent; the layer under it
 * draws the same text with colors for weights, comments and fragments. While typing, Danbooru
 * tags (and fragment names after `<`) are suggested; ↑↓ pick, Enter/Tab insert, Esc closes.
 */
export function PromptEditor({ value, onChange, rows = 4, placeholder, ariaLabel, suggest = true, dupes }: Props): React.JSX.Element {
  const layer = useRef<HTMLPreElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const spans = useMemo(() => highlight(value), [value])
  const [popup, setPopup] = useState<Popup | null>(null)
  const seq = useRef(0)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const close = (): void => {
    seq.current++
    window.clearTimeout(timer.current)
    setPopup(null)
  }

  const lookup = (text: string, caret: number): void => {
    const word = currentWord(text, caret)
    if (!word || (word.kind === 'tag' && word.query.trim().length < MIN_TAG_CHARS)) return close()
    const id = ++seq.current
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      const req: Promise<Item[]> =
        word.kind === 'tag'
          ? api.suggestTags(word.query).then((l) => l.map((s) => ({ kind: 'tag' as const, s })))
          : api.suggestFragments(word.query).then((l) => l.map((s) => ({ kind: 'fragment' as const, s })))
      void req.then(
        (items) => {
          if (id !== seq.current) return
          const at = layer.current && caretPoint(layer.current, word.start)
          if (!items.length || !at) return setPopup(null)
          const above = at.bottom + 260 > window.innerHeight
          setPopup({
            kind: word.kind,
            start: word.start,
            end: caret,
            items,
            active: 0,
            x: Math.max(4, Math.min(at.x, window.innerWidth - 330)),
            y: above ? at.top - 2 : at.bottom + 2,
            above
          })
        },
        () => id === seq.current && setPopup(null)
      )
    }, 90)
  }

  const accept = (item: Item): void => {
    const el = input.current
    if (!el || !popup) return
    const after = value.slice(popup.end)
    let text: string
    if (item.kind === 'fragment') {
      text = after.startsWith('>') ? item.s.name : `${item.s.name}>`
    } else {
      // Add ", " unless a separator already follows.
      text = /^\s*([,|>}\])]|::)/.test(after) ? item.s.tag : `${item.s.tag}, `
    }
    el.focus()
    el.setSelectionRange(popup.start, popup.end)
    // insertText keeps the browser's undo history (Ctrl+Z) and fires a normal input event.
    if (!document.execCommand('insertText', false, text)) {
      onChange(value.slice(0, popup.start) + text + after)
    }
    close()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    // Weight of the selection or the tag at the caret.
    const up = isShortcut(e.nativeEvent, 'weightUp')
    if (up || isShortcut(e.nativeEvent, 'weightDown')) {
      const el = e.currentTarget
      const edit = stepWeight(el.value, el.selectionStart, el.selectionEnd, up ? 0.1 : -0.1)
      if (!edit) return
      e.preventDefault()
      close()
      el.setSelectionRange(edit.start, edit.end)
      if (!document.execCommand('insertText', false, edit.text)) onChange(el.value.slice(0, edit.start) + edit.text + el.value.slice(edit.end))
      requestAnimationFrame(() => el.setSelectionRange(edit.selStart, edit.selEnd))
      return
    }
    if (!popup) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const d = e.key === 'ArrowDown' ? 1 : -1
      setPopup({ ...popup, active: (popup.active + d + popup.items.length) % popup.items.length })
    } else if ((e.key === 'Enter' && !e.ctrlKey && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      accept(popup.items[popup.active]!)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
      close()
    }
  }

  return (
    <div className="pe">
      <pre className="pe-layer" ref={layer} aria-hidden>
        {spans.map((s, i) => {
          switch (s.kind) {
            case 'plain':
              return <span key={i}>{withDupes(s.text, dupes, i)}</span>
            case 'comment':
              return (
                <span key={i} className="pe-comment">
                  {s.text}
                </span>
              )
            case 'fragment':
              return (
                <span key={i} className="pe-fragment">
                  {s.text}
                </span>
              )
            case 'syntax':
              return (
                <span key={i} className="pe-syntax" style={tint(weightColor(s.weight))}>
                  {s.text}
                </span>
              )
            case 'weighted':
              return (
                <span key={i} style={tint(weightColor(s.weight))}>
                  {withDupes(s.text, dupes, i)}
                </span>
              )
          }
        })}
        {/* A trailing newline needs one more line box so the layer matches the textarea. */}
        {'\n'}
      </pre>
      <textarea
        ref={input}
        className="pe-input"
        rows={rows}
        spellCheck={false}
        value={value}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-autocomplete={suggest ? 'list' : undefined}
        aria-expanded={suggest ? !!popup : undefined}
        onChange={(e) => {
          onChange(e.target.value)
          if (suggest) lookup(e.target.value, e.target.selectionStart)
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
        onMouseDown={() => popup && close()}
        onScroll={(e) => {
          if (layer.current) layer.current.scrollTop = e.currentTarget.scrollTop
          if (popup) close()
        }}
      />
      {popup && (
        <ul
          className={popup.above ? 'pe-suggest above' : 'pe-suggest'}
          role="listbox"
          style={{ left: popup.x, top: popup.y }}
          // Keep focus in the textarea while clicking an item.
          onMouseDown={(e) => e.preventDefault()}
        >
          {popup.items.map((it, i) => (
            <li
              key={it.kind === 'tag' ? it.s.tag : it.s.name}
              role="option"
              aria-selected={i === popup.active}
              className={i === popup.active ? 'active' : ''}
              onMouseEnter={() => setPopup({ ...popup, active: i })}
              onClick={() => accept(it)}
            >
              {it.kind === 'tag' ? (
                <>
                  <span className={`pe-s-name cat-${it.s.category}`} title={TAG_CATEGORY_LABEL[it.s.category] ?? ''}>
                    {it.s.alias && <span className="pe-s-alias">{it.s.alias} → </span>}
                    {it.s.tag}
                  </span>
                  <span className={`pe-s-cat cat-${it.s.category}`}>{TAG_CATEGORY_LABEL[it.s.category] ?? ''}</span>
                  <span className="pe-s-meta pe-s-count" title={`${it.s.count.toLocaleString()}장`}>
                    {shortCount(it.s.count)}
                  </span>
                </>
              ) : (
                <>
                  <span className="pe-s-name pe-fragment">&lt;{it.s.name}&gt;</span>
                  <span className="pe-s-meta" title={it.s.preview}>
                    {it.s.lines > 1 ? `${it.s.lines}줄` : it.s.preview}
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
