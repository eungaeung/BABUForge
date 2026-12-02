import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import {
  assignShortcut,
  comboLabel,
  comboOf,
  comboProblem,
  defaultKey,
  KEYBOARD,
  KEYBOARD_NAV,
  keyFor,
  makeCombo,
  modifierOf,
  SHORTCUTS,
  shortcutLabel,
  shortcutsUsing,
  splitCombo,
  type KeyCap,
  type ShortcutId,
  type ShortcutOverrides
} from '@shared/shortcuts'
import type { AppSettings } from '@shared/settings'

const GROUPS = [...new Set(SHORTCUTS.map((s) => s.group))]
const NO_MODS = { ctrl: false, alt: false, shift: false }
const MOD = { Ctrl: 'ctrl', Alt: 'alt', Shift: 'shift' } as const

/** Settings › 단축키: every shortcut with its key; clicking one opens the keyboard. */
export function ShortcutSection({ settings, onSettings }: { settings: AppSettings; onSettings: (p: Partial<AppSettings>) => void }): React.JSX.Element {
  const [editing, setEditing] = useState<ShortcutId | null>(null)
  const overrides = settings.shortcuts
  return (
    <section className="card" id="set-keys">
      <h2>단축키</h2>
      <p className="muted">키를 누르면 키보드 창이 열리고, 거기서 다른 키로 바꿀 수 있습니다. 한글 입력 상태에서도 동작합니다.</p>
      <div className="key-groups">
        {GROUPS.map((g) => (
          <div key={g} className="key-group">
            <h3>{g}</h3>
            {SHORTCUTS.filter((s) => s.group === g).map((s) => {
              const label = comboLabel(keyFor(s.id, overrides))
              return (
                <div key={s.id} className="key-row">
                  <span>{s.label}</span>
                  <button
                    className={`key-btn${s.id in overrides ? ' changed' : ''}`}
                    onClick={() => setEditing(s.id)}
                    title={s.id in overrides ? `바꾼 키 (기본값 ${comboLabel(defaultKey(s.id))})` : '눌러서 바꾸기'}
                    aria-label={`${s.label}: ${label || '없음'}. 바꾸기`}
                  >
                    {label || '없음'}
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <div className="row">
        <button {...help('set.keysReset')} className="ghost" disabled={!Object.keys(overrides).length} onClick={() => onSettings({ shortcuts: {} })}>
          모두 기본값으로
        </button>
        <small className="muted">Esc, Space, 자동완성의 Enter·Tab, 마우스와 함께 쓰는 키는 바꿀 수 없습니다.</small>
      </div>
      {editing && (
        <KeyDialog
          key={editing}
          id={editing}
          overrides={overrides}
          onClose={() => setEditing(null)}
          onSave={(shortcuts) => {
            onSettings({ shortcuts })
            setEditing(null)
          }}
        />
      )}
    </section>
  )
}

/** Picks a key for one shortcut: press it on the real keyboard or click it on the drawn one. */
function KeyDialog(props: { id: ShortcutId; overrides: ShortcutOverrides; onClose: () => void; onSave: (o: ShortcutOverrides) => void }): React.JSX.Element {
  const { id, overrides } = props
  const saved = keyFor(id, overrides)
  const [combo, setCombo] = useState(saved)
  // Held by clicking them; the next key that is clicked gets them.
  const [mods, setMods] = useState(() => (saved ? modsOf(saved) : NO_MODS))
  const panel = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props

  const pick = (next: string): void => {
    setCombo(next)
    setMods(next ? modsOf(next) : NO_MODS)
  }

  useEffect(() => {
    panel.current?.focus()
    // Before every other handler, and none of them gets the key: shortcuts are off in here.
    const down = (e: KeyboardEvent): void => {
      e.stopImmediatePropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        latest.current.onClose()
        return
      }
      // These work the buttons of this window.
      if (!e.ctrlKey && !e.altKey && ['Tab', 'Enter', 'NumpadEnter', 'Space'].includes(e.code)) return
      e.preventDefault()
      const next = e.repeat ? null : comboOf(e)
      if (next) {
        setCombo(next)
        setMods(modsOf(next))
      }
    }
    window.addEventListener('keydown', down, true)
    return () => window.removeEventListener('keydown', down, true)
  }, [])

  const problem = comboProblem(id, combo)
  const losing = problem ? [] : shortcutsUsing(id, combo, overrides)
  const code = combo ? splitCombo(combo).code : ''
  const fallback = defaultKey(id)

  const cap = (c: KeyCap, i: number): React.JSX.Element => {
    const style = { gridColumn: `span ${(c.w ?? 1) * 4}` }
    if (!c.code) return <span key={i} style={style} />
    const mod = modifierOf(c.code)
    if (mod) {
      const name = MOD[mod]
      return (
        <button
          key={c.code}
          className={mods[name] ? 'cap mod on' : 'cap mod'}
          style={style}
          aria-pressed={mods[name]}
          onClick={() => {
            const next = { ...mods, [name]: !mods[name] }
            setMods(next)
            if (code) setCombo(makeCombo(next, code))
          }}
        >
          {c.label}
        </button>
      )
    }
    const here = makeCombo(mods, c.code)
    const bad = comboProblem(id, here)
    const clash = shortcutsUsing(id, here, overrides)
    const elsewhere = SHORTCUTS.filter((s) => s.id !== id && !clash.includes(s.id) && keyFor(s.id, overrides) === here)
    const on = combo === here
    const names = (ids: readonly ShortcutId[]): string => ids.map(shortcutLabel).join(', ')
    const title = bad ?? (clash.length ? `${comboLabel(here)}: ${names(clash)}` : elsewhere.length ? `${comboLabel(here)}: 다른 화면에서 사용 (${names(elsewhere.map((s) => s.id))})` : comboLabel(here))
    return (
      <button
        key={c.code}
        className={`cap${on ? ' on' : ''}${!bad && clash.length ? ' clash' : !bad && elsewhere.length ? ' used' : ''}`}
        style={style}
        disabled={!!bad && !on}
        aria-pressed={on}
        title={title}
        data-code={c.code}
        onClick={() => pick(here)}
      >
        {c.label}
      </button>
    )
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal key-dialog" role="dialog" aria-label={`단축키 바꾸기: ${shortcutLabel(id)}`} tabIndex={-1} ref={panel}>
        <div className="row spread">
          <h3>{shortcutLabel(id)}</h3>
          <kbd className="key-now">{comboLabel(combo) || '없음'}</kbd>
        </div>
        <p className="muted">쓸 키를 실제 키보드에서 누르거나 아래 그림에서 누르세요. 그림에서는 Ctrl · Alt · Shift를 먼저 누릅니다.</p>
        <div className="keyboard">
          {KEYBOARD.map((row, r) => (
            <div key={r} className="keyboard-row">
              <div className="keyboard-main">{row.map(cap)}</div>
              <div className="keyboard-nav">{KEYBOARD_NAV[r]!.map(cap)}</div>
            </div>
          ))}
        </div>
        <div className="row wrap key-legend">
          <span className="cap on" /> 지금 고른 키
          <span className="cap clash" /> 같은 화면에서 쓰는 키
          <span className="cap used" /> 다른 화면에서만 쓰는 키 (함께 써도 됨)
        </div>
        <div className="key-message" role="status">
          {problem ? (
            <span className="error-text">{problem}</span>
          ) : losing.length > 0 ? (
            <span className="warn-text">저장하면 이 키를 쓰던 단축키가 "없음"이 됩니다: {losing.map(shortcutLabel).join(', ')}</span>
          ) : null}
        </div>
        <div className="row spread">
          <div className="row">
            <button className="ghost" disabled={!combo} onClick={() => pick('')}>
              키 없애기
            </button>
            <button className="ghost" disabled={combo === fallback} onClick={() => pick(fallback)}>
              기본값 ({comboLabel(fallback)})
            </button>
          </div>
          <div className="row">
            <button className="ghost" onClick={props.onClose}>
              취소
            </button>
            <button className="primary" disabled={!!problem || combo === saved} onClick={() => props.onSave(assignShortcut(id, combo, overrides))}>
              저장
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

function modsOf(combo: string): { ctrl: boolean; alt: boolean; shift: boolean } {
  const { ctrl, alt, shift } = splitCombo(combo)
  return { ctrl, alt, shift }
}
