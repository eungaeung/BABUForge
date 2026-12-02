import { useMemo } from 'react'
import { comboLabel, comboOf, keyFor, type KeyPress, type ShortcutId, type ShortcutOverrides } from '@shared/shortcuts'
import { useSettings } from './settingsContext'

/** The changed keys. Key handlers read them here, so they need no rebuild after a change. */
let current: ShortcutOverrides = {}
export function setShortcutOverrides(overrides: ShortcutOverrides): void {
  current = overrides
}

/** Whether a key press is this shortcut. Never in the middle of composing a Korean character. */
export function isShortcut(e: KeyPress & { isComposing?: boolean }, id: ShortcutId): boolean {
  const key = keyFor(id, current)
  return key !== '' && !e.isComposing && comboOf(e) === key
}

/** Whether a key press belongs to a text, or to a menu or dialog above the page. */
export function keysTaken(e: KeyboardEvent): boolean {
  return !!(e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]') || !!document.querySelector('.context-menu, .modal-backdrop')
}

/** The current keys for showing: `key` alone, or `title` as "저장 (Ctrl+S)". */
export function useShortcutText(): { key: (id: ShortcutId) => string; title: (text: string, id: ShortcutId) => string } {
  const { shortcuts } = useSettings()
  return useMemo(() => {
    const key = (id: ShortcutId): string => comboLabel(keyFor(id, shortcuts))
    return { key, title: (text, id) => (key(id) ? `${text} (${key(id)})` : text) }
  }, [shortcuts])
}
