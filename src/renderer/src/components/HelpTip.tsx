import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HELP, type HelpEntry, type HelpId } from '../help/content'
import { useShortcutText } from '../shortcuts'
import './help-tip.css'

/** How long the mouse must rest before help shows. */
const DELAY_MS = 600
/** For entries people pass over all the time (folders, pictures). */
const SLOW_MS = 1500
/** Right after another help was showing, going along a row of buttons. */
const NEXT_MS = 120
const NEXT_WINDOW_MS = 500

/** Elements larger than this have the help at the mouse instead of below them. */
const LARGE = { w: 420, h: 110 }
const GAP = 8

/** Holds the `title` of the element under the mouse, so the system tooltip does not show as well. */
const HELD = 'data-held-title'
const TARGETS = `[data-help], [title]:not([title=""]), [${HELD}]`

interface Tip {
  el: HTMLElement
  /** Help entry, or a plain text (an element's `title`). */
  entry: HelpEntry | null
  text: string
  x: number
  y: number
}

const hold = (el: Element): void => {
  const title = el.getAttribute('title')
  if (!title) return
  el.setAttribute(HELD, title)
  el.removeAttribute('title')
}
const release = (el: Element): void => {
  const title = el.getAttribute(HELD)
  if (title === null) return
  el.removeAttribute(HELD)
  // React may have set a newer one meanwhile.
  if (!el.hasAttribute('title')) el.setAttribute('title', title)
}

/**
 * Shows help while the mouse rests on something: its entry in `help/content.ts`, or its `title`.
 * The innermost element with either wins. Pressing a key or button and dragging hide it until the
 * mouse goes somewhere else; scrolling hides it until the mouse moves again.
 */
export function HelpTip(): React.JSX.Element | null {
  const [tip, setTip] = useState<Tip | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const { key } = useShortcutText()

  useEffect(() => {
    let target: HTMLElement | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let shown = false
    let hiddenAt = 0
    let mouse = { x: 0, y: 0 }

    const hide = (): void => {
      clearTimeout(timer)
      if (shown) hiddenAt = Date.now()
      shown = false
      setTip(null)
    }
    const leave = (): void => {
      hide()
      if (target) release(target)
      target = null
    }
    /** Hides the help until the mouse goes to something else. */
    const dismiss = (): void => {
      hide()
      // The click may change the title; it must be in its place by then.
      if (target) release(target)
    }
    const show = (el: HTMLElement): void => {
      if (!el.isConnected) return leave()
      const entry: HelpEntry | null = HELP[el.dataset['help'] as HelpId] ?? null
      const text = el.getAttribute('title') ?? el.getAttribute(HELD) ?? ''
      if (!entry && !text) return
      hold(el)
      shown = true
      setTip({ el, entry, text, ...mouse })
    }
    const over = (e: PointerEvent): void => {
      mouse = { x: e.clientX, y: e.clientY }
      if (e.pointerType === 'touch' || e.buttons) return
      const el = (e.target as Element).closest?.<HTMLElement>(TARGETS) ?? null
      if (el === target) return
      leave()
      if (!el) return
      target = el
      hold(el)
      const entry: HelpEntry | undefined = HELP[el.dataset['help'] as HelpId]
      timer = setTimeout(() => show(el), entry?.slow ? SLOW_MS : Date.now() - hiddenAt < NEXT_WINDOW_MS ? NEXT_MS : DELAY_MS)
    }
    const move = (e: PointerEvent): void => {
      mouse = { x: e.clientX, y: e.clientY }
      // After scrolling, the mouse may rest on something new without ever having entered it.
      if (!target) over(e)
    }
    const out = (e: PointerEvent): void => {
      // Only when the mouse leaves the window; everything else comes as another "over".
      if (!e.relatedTarget) leave()
    }
    const watch = setInterval(() => {
      // The element can go away under a resting mouse (a closed menu, another page).
      if (target && !target.getClientRects().length) leave()
    }, 250)

    const on = { capture: true, passive: true }
    window.addEventListener('pointerover', over, on)
    window.addEventListener('pointermove', move, on)
    window.addEventListener('pointerout', out, on)
    for (const type of ['pointerdown', 'keydown', 'dragstart'] as const) window.addEventListener(type, dismiss, on)
    for (const type of ['wheel', 'scroll'] as const) window.addEventListener(type, leave, on)
    window.addEventListener('blur', leave)
    return () => {
      clearInterval(watch)
      leave()
      window.removeEventListener('pointerover', over, on)
      window.removeEventListener('pointermove', move, on)
      window.removeEventListener('pointerout', out, on)
      for (const type of ['pointerdown', 'keydown', 'dragstart'] as const) window.removeEventListener(type, dismiss, on)
      for (const type of ['wheel', 'scroll'] as const) window.removeEventListener(type, leave, on)
      window.removeEventListener('blur', leave)
    }
  }, [])

  // Below the element, or above it when there is no room. Next to menus and the column of paint
  // tools, so it does not cover what comes next there. Always inside the window.
  useLayoutEffect(() => {
    const b = box.current
    if (!tip || !b) return
    const r = tip.el.getBoundingClientRect()
    const { width: w, height: h } = b.getBoundingClientRect()
    const large = r.width > LARGE.w || r.height > LARGE.h
    const column = tip.el.closest('[role="menu"], [role="toolbar"][aria-orientation="vertical"]')?.getBoundingClientRect()
    const top = large ? tip.y - GAP : r.top
    const bottom = large ? tip.y + 2 * GAP : r.bottom
    let x = large ? tip.x : Math.min(tip.x - 2 * GAP, r.left + r.width / 2)
    let y = bottom + GAP
    if (column) {
      x = column.right + GAP + w > window.innerWidth - GAP ? column.left - GAP - w : column.right + GAP
      y = r.top
    } else if (y + h > window.innerHeight - GAP) y = top - h - GAP
    x = Math.max(GAP, Math.min(window.innerWidth - w - GAP, x))
    y = Math.max(GAP, Math.min(window.innerHeight - h - GAP, y))
    b.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
    b.style.visibility = 'visible'
  }, [tip])

  if (!tip) return null
  const { entry } = tip
  // A plain text of several lines starts with its name.
  const [first = '', ...rest] = tip.text.split('\n')
  const shortcuts = (entry?.keys ?? []).map(key).filter(Boolean)
  return createPortal(
    <div ref={box} className={entry || rest.length ? 'help-tip' : 'help-tip plain'} role="tooltip">
      {entry ? (
        <>
          <strong>{entry.title}</strong>
          <p>{entry.text}</p>
          {entry.how && (
            <ul>
              {entry.how.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          {shortcuts.length > 0 && (
            <div className="help-tip-keys">
              단축키{' '}
              {shortcuts.map((k) => (
                <kbd key={k}>{k}</kbd>
              ))}
            </div>
          )}
        </>
      ) : rest.length ? (
        <>
          <strong>{first}</strong>
          <p>{rest.join('\n')}</p>
        </>
      ) : (
        first
      )}
    </div>,
    document.body
  )
}
