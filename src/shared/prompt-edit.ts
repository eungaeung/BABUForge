/** Text operations behind prompt editor shortcuts. Pure functions so they can be tested. */

export interface TextEdit {
  /** Range of the original text to replace. */
  start: number
  end: number
  text: string
  /** Selection to set afterwards, in the new text. */
  selStart: number
  selEnd: number
}

const WEIGHT = /(-?\d+(?:\.\d+)?)::([^]*?)::/g

/** The tag around `caret`: text between the nearest commas / line breaks, trimmed. */
export function tagAt(text: string, caret: number): { start: number; end: number } | null {
  const left = Math.max(text.lastIndexOf(',', caret - 1), text.lastIndexOf('\n', caret - 1)) + 1
  const nextComma = text.indexOf(',', caret)
  const nextLine = text.indexOf('\n', caret)
  const right = [nextComma, nextLine].filter((i) => i >= 0).reduce((a, b) => Math.min(a, b), text.length)
  let s = left
  let e = right
  while (s < e && /\s/.test(text[s]!)) s++
  while (e > s && /\s/.test(text[e - 1]!)) e--
  return s < e ? { start: s, end: e } : null
}

function fmt(w: number): string {
  return (Math.round(w * 10) / 10).toFixed(1)
}

/**
 * Ctrl+↑ / Ctrl+↓: raises or lowers the weight of the selection (or the tag at the caret) by 0.1.
 * Plain text becomes `1.1::tag ::`; an existing `w::…::` around it changes its number, and
 * reaching 1.0 removes the weight again.
 */
export function stepWeight(text: string, selStart: number, selEnd: number, delta: 0.1 | -0.1): TextEdit | null {
  // Inside an existing weight group?
  for (const m of text.matchAll(WEIGHT)) {
    const start = m.index!
    const end = start + m[0].length
    if (selStart >= start && selEnd <= end && (selStart < end || selStart === selEnd)) {
      const inner = m[2]!
      const next = Math.round((Number(m[1]) + delta) * 10) / 10
      if (Math.abs(next - 1) < 1e-9) {
        const plain = inner.trim()
        return { start, end, text: plain, selStart: start, selEnd: start + plain.length }
      }
      const numText = fmt(next)
      const innerStart = start + numText.length + 2
      return { start, end, text: `${numText}::${inner}::`, selStart: innerStart, selEnd: innerStart + inner.trimEnd().length }
    }
  }
  const range = selStart !== selEnd ? { start: selStart, end: selEnd } : tagAt(text, selStart)
  if (!range) return null
  const tag = text.slice(range.start, range.end).trim()
  if (!tag) return null
  const numText = fmt(1 + delta)
  const replaced = `${numText}::${tag} ::`
  const innerStart = range.start + numText.length + 2
  return { start: range.start, end: range.end, text: replaced, selStart: innerStart, selEnd: innerStart + tag.length }
}

/** Comparable form of a tag: no weights or brackets, lower case, single spaces. */
export function tagKeyOf(tag: string): string {
  return tag
    .replace(/-?\d+(?:\.\d+)?::/g, '')
    .replace(/::/g, '')
    .replace(/[{}[\]()]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/** Tags that appear more than once across these prompt texts (comment lines ignored). */
export function duplicateTags(texts: string[]): Set<string> {
  const seen = new Set<string>()
  const dup = new Set<string>()
  for (const t of texts) {
    for (const line of t.split('\n')) {
      if (line.trimStart().startsWith('#')) continue
      for (const part of line.split(',')) {
        const k = tagKeyOf(part)
        // Fragments and inline choices are not tags.
        if (!k || k.includes('<') || k.includes('|')) continue
        if (seen.has(k)) dup.add(k)
        seen.add(k)
      }
    }
  }
  return dup
}
