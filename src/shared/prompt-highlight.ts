/**
 * Splits prompt text into spans for the editor's color layer.
 * - `#` comment lines: gray
 * - `<…>` fragment / random syntax: green
 * - weighted text: colored by its weight, from blue (-2) through purple (0) to red (+2)
 *   Weight sources: `N::text::` sets N; each `{}` multiplies by 1.05, each `[]` divides by 1.05.
 * Text with no weight syntax gets no color.
 */

export type Span =
  | { kind: 'plain'; text: string }
  | { kind: 'comment'; text: string }
  | { kind: 'fragment'; text: string }
  | { kind: 'syntax'; text: string; weight: number }
  | { kind: 'weighted'; text: string; weight: number }

const BRACE = 1.05

export function highlight(text: string): Span[] {
  const spans: Span[] = []
  const push = (s: Span): void => {
    const last = spans[spans.length - 1]
    if (last && last.kind === s.kind && (last as { weight?: number }).weight === (s as { weight?: number }).weight) {
      last.text += s.text
    } else spans.push({ ...s })
  }

  // Weight state carries across lines, like the model's parser.
  let numeric: number | null = null
  let braces = 0

  const lines = text.split('\n')
  lines.forEach((line, li) => {
    const nl = li < lines.length - 1 ? '\n' : ''
    if (line.trimStart().startsWith('#')) {
      push({ kind: 'comment', text: line + nl })
      return
    }
    let i = 0
    while (i < line.length) {
      const rest = line.slice(i)
      const frag = /^<[^<>\n]+>/.exec(rest)
      if (frag) {
        push({ kind: 'fragment', text: frag[0] })
        i += frag[0].length
        continue
      }
      const weight = (): number => (numeric ?? 1) * BRACE ** braces
      const open = numeric === null ? /^(-?\d+(?:\.\d+)?|-?\.\d+)::/.exec(rest) : null
      if (open) {
        numeric = Number(open[1])
        push({ kind: 'syntax', text: open[0], weight: weight() })
        i += open[0].length
        continue
      }
      if (numeric !== null && rest.startsWith('::')) {
        push({ kind: 'syntax', text: '::', weight: weight() })
        numeric = null
        i += 2
        continue
      }
      const ch = line[i]!
      if (ch === '{' || ch === '[') {
        braces += ch === '{' ? 1 : -1
        push({ kind: 'syntax', text: ch, weight: weight() })
        i++
        continue
      }
      if (ch === '}' || ch === ']') {
        push({ kind: 'syntax', text: ch, weight: weight() })
        braces -= ch === '}' ? 1 : -1
        i++
        continue
      }
      if (numeric === null && braces === 0) push({ kind: 'plain', text: ch })
      else push({ kind: 'weighted', text: ch, weight: weight() })
      i++
    }
    if (nl) {
      if (numeric === null && braces === 0) push({ kind: 'plain', text: nl })
      else push({ kind: 'weighted', text: nl, weight: (numeric ?? 1) * BRACE ** braces })
    }
  })
  return spans
}

const BLUE = [59, 130, 246]
const PURPLE = [168, 85, 247]
const RED = [239, 68, 68]

/** -2 → blue, 0 → purple, +2 → red, clamped outside that range. */
export function weightColor(weight: number): string {
  const w = Math.max(-2, Math.min(2, weight))
  const [a, b, t] = w < 0 ? [BLUE, PURPLE, (w + 2) / 2] : [PURPLE, RED, w / 2]
  const c = a.map((v, i) => Math.round(v + (b[i]! - v) * t))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}
