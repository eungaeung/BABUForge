/**
 * Keyboard shortcuts: what can be changed, the default keys, and the rules for other keys.
 *
 * A key combination is text such as "Ctrl+Shift+KeyI". It names the physical key (`event.code`), so
 * shortcuts also work while the Korean input method is on. Modifiers are always in the order
 * Ctrl, Alt, Shift. An empty text means "no key".
 *
 * Keys that stay as they are: Esc, Enter / Tab in lists and texts, Space (panning), and everything
 * done together with the mouse.
 */

/** Where a shortcut works. Two shortcuts can share a key when they have no place in common. */
export type ShortcutPlace = 'main' | 'scene' | 'paint' | 'compare' | 'library' | 'settings' | 'viewer' | 'mask'

const EVERYWHERE: readonly ShortcutPlace[] = ['main', 'scene', 'paint', 'compare', 'library', 'settings', 'viewer', 'mask']
const PROMPT: readonly ShortcutPlace[] = ['main', 'scene']

interface Def {
  id: string
  group: string
  label: string
  key: string
  where: readonly ShortcutPlace[]
  /** Also works while typing, so it needs Ctrl, Alt or an F key. */
  typing?: boolean
}

const defs = <const T extends readonly Def[]>(list: T): T => list

export const SHORTCUTS = defs([
  { id: 'tab.main', group: '전체', label: '메인 탭', key: 'Ctrl+Digit1', where: EVERYWHERE, typing: true },
  { id: 'tab.scene', group: '전체', label: '씬 탭', key: 'Ctrl+Digit2', where: EVERYWHERE, typing: true },
  { id: 'tab.editor', group: '전체', label: '편집기 탭', key: 'Ctrl+Digit3', where: EVERYWHERE, typing: true },
  { id: 'tab.library', group: '전체', label: '라이브러리 탭', key: 'Ctrl+Digit4', where: EVERYWHERE, typing: true },
  { id: 'tab.settings', group: '전체', label: '설정 탭', key: 'Ctrl+Digit5', where: EVERYWHERE, typing: true },
  { id: 'help', group: '전체', label: '단축키 목록', key: 'Shift+Slash', where: EVERYWHERE },

  { id: 'generate', group: '프롬프트', label: '생성 (씬에서는 예약 생성)', key: 'Ctrl+Enter', where: [...PROMPT, 'viewer'], typing: true },
  { id: 'find', group: '프롬프트', label: '찾기·바꾸기', key: 'Ctrl+KeyF', where: PROMPT, typing: true },
  { id: 'weightUp', group: '프롬프트', label: '고른 태그(또는 커서의 태그) 가중치 0.1 올리기', key: 'Ctrl+ArrowUp', where: PROMPT, typing: true },
  { id: 'weightDown', group: '프롬프트', label: '고른 태그(또는 커서의 태그) 가중치 0.1 내리기', key: 'Ctrl+ArrowDown', where: PROMPT, typing: true },

  { id: 'history.prev', group: '메인', label: '히스토리 이전 이미지', key: 'ArrowLeft', where: ['main'] },
  { id: 'history.next', group: '메인', label: '히스토리 다음 이미지', key: 'ArrowRight', where: ['main'] },

  { id: 'tool.pen', group: '편집기 › 그림', label: 'G펜', key: 'KeyB', where: ['paint'] },
  { id: 'tool.pencil', group: '편집기 › 그림', label: '연필', key: 'KeyP', where: ['paint'] },
  { id: 'tool.airbrush', group: '편집기 › 그림', label: '에어브러시', key: 'KeyA', where: ['paint'] },
  { id: 'tool.eraser', group: '편집기 › 그림', label: '지우개', key: 'KeyE', where: ['paint'] },
  { id: 'tool.mosaic', group: '편집기 › 그림', label: '모자이크', key: 'KeyM', where: ['paint'] },
  { id: 'tool.blur', group: '편집기 › 그림', label: '블러', key: 'KeyU', where: ['paint'] },
  { id: 'tool.fill', group: '편집기 › 그림', label: '채우기', key: 'KeyG', where: ['paint'] },
  { id: 'tool.rect', group: '편집기 › 그림', label: '사각형 선택', key: 'KeyR', where: ['paint'] },
  { id: 'tool.lasso', group: '편집기 › 그림', label: '올가미', key: 'KeyL', where: ['paint'] },
  { id: 'tool.move', group: '편집기 › 그림', label: '이동', key: 'KeyV', where: ['paint'] },
  { id: 'tool.text', group: '편집기 › 그림', label: '문자', key: 'KeyT', where: ['paint'] },
  { id: 'tool.picker', group: '편집기 › 그림', label: '스포이드', key: 'KeyI', where: ['paint'] },
  { id: 'brush.smaller', group: '편집기 › 그림', label: '브러시 작게 (인페인팅 마스크에서도)', key: 'BracketLeft', where: ['paint', 'mask'] },
  { id: 'brush.larger', group: '편집기 › 그림', label: '브러시 크게 (인페인팅 마스크에서도)', key: 'BracketRight', where: ['paint', 'mask'] },
  { id: 'undo', group: '편집기 › 그림', label: '되돌리기 (인페인팅 마스크에서도)', key: 'Ctrl+KeyZ', where: ['paint', 'mask'] },
  { id: 'redo', group: '편집기 › 그림', label: '다시', key: 'Ctrl+KeyY', where: ['paint'] },
  { id: 'paint.save', group: '편집기 › 그림', label: '저장', key: 'Ctrl+KeyS', where: ['paint'] },
  { id: 'selection.drop', group: '편집기 › 그림', label: '선택 해제', key: 'Ctrl+KeyD', where: ['paint'] },
  { id: 'selection.invert', group: '편집기 › 그림', label: '선택 반전', key: 'Ctrl+Shift+KeyI', where: ['paint'] },

  { id: 'compare.before', group: '편집기 › 비교', label: '전 보기 (비교 방식이 "← →"일 때)', key: 'ArrowLeft', where: ['compare'] },
  { id: 'compare.after', group: '편집기 › 비교', label: '후 보기 (비교 방식이 "← →"일 때)', key: 'ArrowRight', where: ['compare'] },

  { id: 'viewer.prev', group: '크게 보기', label: '이전 이미지', key: 'ArrowLeft', where: ['viewer'] },
  { id: 'viewer.next', group: '크게 보기', label: '다음 이미지', key: 'ArrowRight', where: ['viewer'] },
  { id: 'viewer.favorite', group: '크게 보기', label: '즐겨찾기 켜기·끄기', key: 'KeyF', where: ['viewer'] },
  { id: 'viewer.trash', group: '크게 보기', label: '휴지통으로 (되돌리기 가능)', key: 'Delete', where: ['viewer'] },

  { id: 'library.selectAll', group: '라이브러리', label: '전체 선택', key: 'Ctrl+KeyA', where: ['library'] }
])

export type ShortcutId = (typeof SHORTCUTS)[number]['id']
/** Changed keys only; '' = the shortcut has no key. */
export type ShortcutOverrides = Partial<Record<ShortcutId, string>>

const BY_ID = new Map<string, Def>(SHORTCUTS.map((s) => [s.id, s]))
const defOf = (id: ShortcutId): Def => BY_ID.get(id)!

export const shortcutLabel = (id: ShortcutId): string => defOf(id).label
export const defaultKey = (id: ShortcutId): string => defOf(id).key
export const keyFor = (id: ShortcutId, overrides: ShortcutOverrides): string => overrides[id] ?? defOf(id).key

// ---------------------------------------------------------------- keys

/** One key of the drawn keyboard. `w` is its width in normal keys; no code = a gap. */
export interface KeyCap {
  code?: string
  label: string
  w?: number
}

const letters = (s: string): KeyCap[] => [...s].map((c) => ({ code: `Key${c}`, label: c }))
const k = (code: string, label: string, w?: number): KeyCap => ({ code, label, ...(w ? { w } : {}) })
const gap = (w: number): KeyCap => ({ label: '', w })

/** Main part of the keyboard (15 keys wide). */
export const KEYBOARD: KeyCap[][] = [
  [k('Escape', 'Esc'), gap(1), ...[1, 2, 3, 4].map((n) => k(`F${n}`, `F${n}`)), gap(0.5), ...[5, 6, 7, 8].map((n) => k(`F${n}`, `F${n}`)), gap(0.5), ...[9, 10, 11, 12].map((n) => k(`F${n}`, `F${n}`))],
  [k('Backquote', '`'), ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n) => k(`Digit${n}`, String(n))), k('Minus', '-'), k('Equal', '='), k('Backspace', '⌫ Back', 2)],
  [k('Tab', 'Tab', 1.5), ...letters('QWERTYUIOP'), k('BracketLeft', '['), k('BracketRight', ']'), k('Backslash', '\\', 1.5)],
  [k('CapsLock', 'Caps', 1.75), ...letters('ASDFGHJKL'), k('Semicolon', ';'), k('Quote', "'"), k('Enter', 'Enter', 2.25)],
  [k('ShiftLeft', 'Shift', 2.25), ...letters('ZXCVBNM'), k('Comma', ','), k('Period', '.'), k('Slash', '/'), k('ShiftRight', 'Shift', 2.75)],
  [k('ControlLeft', 'Ctrl', 1.5), k('MetaLeft', 'Win', 1.25), k('AltLeft', 'Alt', 1.25), k('Space', 'Space', 6), k('Lang1', '한/영', 1.5), k('Lang2', '한자', 1.5), k('ControlRight', 'Ctrl', 2)]
]

/** The block right of it (3 keys wide), row by row next to `KEYBOARD`. */
export const KEYBOARD_NAV: KeyCap[][] = [
  [gap(3)],
  [k('Insert', 'Ins'), k('Home', 'Home'), k('PageUp', 'PgUp')],
  [k('Delete', 'Del'), k('End', 'End'), k('PageDown', 'PgDn')],
  [gap(3)],
  [gap(1), k('ArrowUp', '↑'), gap(1)],
  [k('ArrowLeft', '←'), k('ArrowDown', '↓'), k('ArrowRight', '→')]
]

export type Modifier = 'Ctrl' | 'Alt' | 'Shift'

/** The modifier a key cap stands for, if any. */
export function modifierOf(code: string): Modifier | null {
  const m = /^(Control|Alt|Shift)(Left|Right)$/.exec(code)
  return m ? (m[1] === 'Control' ? 'Ctrl' : (m[1] as Modifier)) : null
}

const NEVER = new Set(['CapsLock', 'MetaLeft', 'Lang1', 'Lang2'])
const KEY_LABEL = new Map<string, string>(
  [...KEYBOARD, ...KEYBOARD_NAV]
    .flat()
    .filter((c): c is KeyCap & { code: string } => !!c.code && !modifierOf(c.code) && !NEVER.has(c.code))
    .map((c) => [c.code, c.code === 'Backspace' ? 'Backspace' : c.label])
)

/** Pen tablets and similar tools can send a key without its place on the keyboard; this finds it. */
const SYMBOLS: Record<string, string> = {
  '`': 'Backquote', '~': 'Backquote', '-': 'Minus', _: 'Minus', '=': 'Equal', '+': 'Equal',
  '[': 'BracketLeft', '{': 'BracketLeft', ']': 'BracketRight', '}': 'BracketRight', '\\': 'Backslash', '|': 'Backslash',
  ';': 'Semicolon', ':': 'Semicolon', "'": 'Quote', '"': 'Quote', ',': 'Comma', '<': 'Comma', '.': 'Period', '>': 'Period',
  '/': 'Slash', '?': 'Slash', ' ': 'Space'
}
function codeFromKey(key: string): string {
  if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`
  if (/^\d$/.test(key)) return `Digit${key}`
  return SYMBOLS[key] ?? key
}

export interface KeyPress {
  code: string
  key: string
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
}

export function makeCombo(mods: { ctrl: boolean; alt: boolean; shift: boolean }, code: string): string {
  return `${mods.ctrl ? 'Ctrl+' : ''}${mods.alt ? 'Alt+' : ''}${mods.shift ? 'Shift+' : ''}${code}`
}

/** The combination of a key press, or null when it is not one (a modifier alone, the Windows key, …). */
export function comboOf(e: KeyPress): string | null {
  if (e.metaKey) return null
  let code = e.code
  if (code === 'NumpadEnter') code = 'Enter'
  // The number pad counts as the digits, or as arrows and Home/End when Num Lock is off.
  else if (!code || /^Numpad\d$/.test(code) || code === 'NumpadDecimal') code = codeFromKey(e.key)
  return KEY_LABEL.has(code) ? makeCombo({ ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey }, code) : null
}

export function splitCombo(combo: string): { ctrl: boolean; alt: boolean; shift: boolean; code: string } {
  const parts = combo.split('+')
  return { ctrl: parts.includes('Ctrl'), alt: parts.includes('Alt'), shift: parts.includes('Shift'), code: parts[parts.length - 1]! }
}

/** How a combination is written on screen ('' = no key). */
export function comboLabel(combo: string): string {
  if (!combo) return ''
  if (combo === 'Shift+Slash') return '?'
  const { code, ...mods } = splitCombo(combo)
  return makeCombo(mods, KEY_LABEL.get(code) ?? code)
}

// ---------------------------------------------------------------- rules

/** Keys the window itself uses (close, reload, zoom, full screen, …). */
const WINDOW_KEYS = new Set([
  'Alt+F4', 'Ctrl+KeyR', 'Ctrl+Shift+KeyR', 'Ctrl+KeyW', 'Ctrl+KeyM', 'Ctrl+Digit0', 'Ctrl+Minus', 'Ctrl+Equal', 'Ctrl+Shift+Equal', 'F11', 'Ctrl+Alt+Delete'
])
/** Keys that edit text; a shortcut that works while typing must leave them alone. */
const TEXT_KEYS = new Set([
  ...['A', 'C', 'V', 'X', 'Y', 'Z'].map((c) => `Ctrl+Key${c}`),
  'Ctrl+Shift+KeyV', 'Ctrl+Shift+KeyZ',
  ...['Backspace', 'Delete', 'Insert', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].flatMap((c) => [`Ctrl+${c}`, `Ctrl+Shift+${c}`])
])

/** Why a shortcut cannot use this combination, or null when it can. */
export function comboProblem(id: ShortcutId, combo: string): string | null {
  if (!combo) return null
  const { code, ctrl, alt, shift } = splitCombo(combo)
  if (!KEY_LABEL.has(code) || combo !== makeCombo({ ctrl, alt, shift }, code)) return '이 키는 쓸 수 없습니다.'
  if (code === 'Escape' || code === 'Tab' || code === 'Space') return `${KEY_LABEL.get(code)} 키는 닫기·이동 같은 정해진 일에 쓰여서 바꿀 수 없습니다.`
  if (code === 'Enter' && !ctrl && !alt) return 'Enter는 Ctrl이나 Alt와 함께만 쓸 수 있습니다.'
  if (WINDOW_KEYS.has(combo)) return '창 닫기·새로고침·확대처럼 창 자체가 쓰는 키입니다.'
  if (defOf(id).typing) {
    if (!ctrl && !alt && !/^F\d+$/.test(code)) return '글자를 적는 중에도 쓰는 단축키라서 Ctrl, Alt, F1~F12 중 하나가 필요합니다.'
    if (TEXT_KEYS.has(combo)) return '글자를 고칠 때 쓰는 키(복사·붙여넣기·되돌리기 등)입니다.'
  }
  return null
}

/** Other shortcuts with this combination that work in the same place. */
export function shortcutsUsing(id: ShortcutId, combo: string, overrides: ShortcutOverrides): ShortcutId[] {
  if (!combo) return []
  const { where } = defOf(id)
  return SHORTCUTS.filter((s) => s.id !== id && keyFor(s.id, overrides) === combo && (s.where as readonly ShortcutPlace[]).some((p) => where.includes(p))).map((s) => s.id)
}

/** Gives a shortcut this combination. Others that used it in the same place lose their key. */
export function assignShortcut(id: ShortcutId, combo: string, overrides: ShortcutOverrides): ShortcutOverrides {
  const out: ShortcutOverrides = { ...overrides, [id]: combo }
  for (const other of shortcutsUsing(id, combo, overrides)) out[other] = ''
  return sanitizeShortcuts(out)
}

/** Keeps known shortcuts with usable keys that differ from the default. */
export function sanitizeShortcuts(input: unknown): ShortcutOverrides {
  const out: ShortcutOverrides = {}
  if (!input || typeof input !== 'object') return out
  for (const s of SHORTCUTS) {
    const combo = (input as Record<string, unknown>)[s.id]
    if (typeof combo === 'string' && combo !== s.key && !comboProblem(s.id, combo)) out[s.id] = combo
  }
  return out
}
