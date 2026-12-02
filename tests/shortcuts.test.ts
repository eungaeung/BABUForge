import { describe, expect, it } from 'vitest'
import { sanitizeSettings } from '@shared/settings'
import {
  assignShortcut,
  comboLabel,
  comboOf,
  comboProblem,
  KEYBOARD,
  KEYBOARD_NAV,
  keyFor,
  sanitizeShortcuts,
  SHORTCUTS,
  shortcutsUsing,
  type KeyPress
} from '@shared/shortcuts'

const press = (code: string, key: string, mods: Partial<KeyPress> = {}): KeyPress => ({ code, key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })

describe('shortcuts', () => {
  it('have usable default keys that do not collide', () => {
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length)
    // The window's own Ctrl+Shift+I is blocked while painting, where it inverts the selection.
    for (const s of SHORTCUTS) {
      expect([s.id, comboProblem(s.id, s.key)]).toEqual([s.id, null])
      expect([s.id, shortcutsUsing(s.id, s.key, {})]).toEqual([s.id, []])
    }
  })

  it('read the physical key, so the Korean input method does not matter', () => {
    expect(comboOf(press('KeyF', 'ㄹ'))).toBe('KeyF')
    expect(comboOf(press('KeyZ', 'Process', { ctrlKey: true }))).toBe('Ctrl+KeyZ')
    expect(comboOf(press('KeyI', 'I', { ctrlKey: true, shiftKey: true, altKey: true }))).toBe('Ctrl+Alt+Shift+KeyI')
    expect(comboOf(press('ControlLeft', 'Control', { ctrlKey: true }))).toBeNull()
    expect(comboOf(press('KeyF', 'f', { metaKey: true }))).toBeNull()
    expect(comboOf(press('Lang1', 'HangulMode'))).toBeNull()
  })

  it('know the number pad, and tools that send keys without a place', () => {
    expect(comboOf(press('Numpad1', '1', { ctrlKey: true }))).toBe('Ctrl+Digit1')
    expect(comboOf(press('Numpad4', 'ArrowLeft'))).toBe('ArrowLeft')
    expect(comboOf(press('NumpadDecimal', 'Delete'))).toBe('Delete')
    expect(comboOf(press('NumpadEnter', 'Enter', { ctrlKey: true }))).toBe('Ctrl+Enter')
    expect(comboOf(press('', 'z', { ctrlKey: true }))).toBe('Ctrl+KeyZ')
    expect(comboOf(press('', '['))).toBe('BracketLeft')
    expect(comboOf(press('', 'F5'))).toBe('F5')
    expect(comboOf(press('', 'Process'))).toBeNull()
  })

  it('are written in a readable way', () => {
    expect(['Ctrl+Shift+KeyI', 'Ctrl+Digit1', 'Ctrl+ArrowUp', 'BracketLeft', 'Delete', 'Shift+Slash', ''].map(comboLabel)).toEqual(['Ctrl+Shift+I', 'Ctrl+1', 'Ctrl+↑', '[', 'Del', '?', ''])
  })

  it('refuse keys that would break something', () => {
    for (const combo of ['Escape', 'Ctrl+Escape', 'Space', 'Tab', 'Enter', 'Shift+Enter', 'Ctrl+KeyR', 'F11', 'Alt+F4', 'CapsLock', 'ShiftLeft', 'Shift+Ctrl+KeyB', 'nonsense']) {
      expect([combo, comboProblem('tool.pen', combo)]).toEqual([combo, expect.any(String)])
    }
    expect(comboProblem('tool.pen', 'KeyQ')).toBeNull()
    expect(comboProblem('tool.pen', 'Ctrl+KeyC')).toBeNull()
    // Works while typing: it must not write or edit text.
    for (const combo of ['KeyG', 'Shift+KeyG', 'Ctrl+KeyC', 'Ctrl+KeyZ', 'Ctrl+Backspace']) expect([combo, comboProblem('generate', combo)]).toEqual([combo, expect.any(String)])
    for (const combo of ['Alt+KeyG', 'F9', 'Shift+F9', 'Ctrl+KeyG', '']) expect([combo, comboProblem('generate', combo)]).toEqual([combo, null])
  })

  it('take a key away only from shortcuts of the same place', () => {
    // The arrows are shared by the history, the viewer and the comparison.
    expect(shortcutsUsing('history.prev', 'ArrowRight', {})).toEqual(['history.next'])
    expect(shortcutsUsing('tool.pen', 'KeyF', {})).toEqual([]) // only the viewer uses F
    expect(shortcutsUsing('tool.pen', 'KeyP', {})).toEqual(['tool.pencil'])

    const changed = assignShortcut('tool.pen', 'KeyP', {})
    expect(changed).toEqual({ 'tool.pen': 'KeyP', 'tool.pencil': '' })
    expect([keyFor('tool.pen', changed), keyFor('tool.pencil', changed), keyFor('tool.eraser', changed)]).toEqual(['KeyP', '', 'KeyE'])
    // Back to the defaults, one after the other.
    const back = assignShortcut('tool.pen', 'KeyB', changed)
    expect(back).toEqual({ 'tool.pencil': '' })
    expect(assignShortcut('tool.pencil', 'KeyP', back)).toEqual({})
    // The tab keys work everywhere.
    expect(assignShortcut('paint.save', 'Ctrl+Digit1', {})).toEqual({ 'paint.save': 'Ctrl+Digit1', 'tab.main': '' })
  })

  it('are kept in the settings only when they make sense', () => {
    expect(sanitizeSettings({ shortcuts: { 'tool.pen': 'KeyQ', 'tool.text': '', 'tool.move': 'KeyV', generate: 'KeyG', unknown: 'KeyX', find: 5 } }).shortcuts).toEqual({ 'tool.pen': 'KeyQ', 'tool.text': '' })
    expect(sanitizeShortcuts(null)).toEqual({})
    expect(sanitizeSettings({ shortcuts: [] as never }).shortcuts).toEqual({})
    expect(sanitizeSettings({ shortcuts: null }).shortcuts).toEqual({})
  })

  it('can all be found on the drawn keyboard, whose rows are equally wide', () => {
    const width = (row: { w?: number }[]): number => row.reduce((n, c) => n + (c.w ?? 1), 0)
    expect(KEYBOARD.map(width)).toEqual(KEYBOARD.map(() => 15))
    expect(KEYBOARD_NAV.map(width)).toEqual(KEYBOARD.map(() => 3))
    const codes = [...KEYBOARD, ...KEYBOARD_NAV].flat().flatMap((c) => c.code ?? [])
    expect(new Set(codes).size).toBe(codes.length)
    for (const s of SHORTCUTS) expect(codes).toContain(s.key.split('+').pop())
  })
})
