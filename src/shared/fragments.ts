/**
 * Fragment syntax inside prompts:
 *   <name>     a library fragment. One line = fixed text; several lines = one picked at random.
 *   <*name>    the same fragment, but lines are taken in order (a counter per fragment).
 *   <a|b|c>    pick one of the inline options at random.
 * Lines starting with `#` inside a fragment are comments. Fragments may contain fragments
 * (up to 10 levels). An unknown name is left as written and reported.
 */

export interface FragmentSource {
  /** Content by lower-case name. */
  contents: Map<string, string>
  /** Returns the next sequential index for a fragment and advances it. */
  nextIndex(name: string): number
  random?: () => number
  /**
   * Picks the option for the n-th random choice in the text (in the order they are filled in).
   * Overrides `random`; used by "최종 프롬프트" to re-roll one choice at a time.
   */
  choose?: (occurrence: number, count: number) => number
  /** Wraps every random choice in pick markers (see `PICK_OPEN`), for the "최종 프롬프트" view. */
  mark?: boolean
}

/**
 * Pick markers: `PICK_OPEN occurrence:count:index PICK_MID text PICK_CLOSE`. Private-use characters,
 * so they never collide with prompt text. `stripPicks` removes them.
 */
export const PICK_OPEN = '\uE000'
export const PICK_MID = '\uE001'
export const PICK_CLOSE = '\uE002'

export function stripPicks(text: string): string {
  return text.replace(/\uE000[^\uE001]*\uE001|\uE002/g, '')
}

export type PickPart = string | { occurrence: number; count: number; index: number; parts: PickPart[] }

/** Splits marked text into plain strings and (possibly nested) picks. */
export function parsePicks(text: string): PickPart[] {
  let i = 0
  const read = (): PickPart[] => {
    const out: PickPart[] = []
    let plain = ''
    while (i < text.length) {
      const ch = text[i]!
      if (ch === PICK_CLOSE) {
        i++
        break
      }
      if (ch === PICK_OPEN) {
        const mid = text.indexOf(PICK_MID, i)
        if (mid < 0) {
          plain += text.slice(i)
          i = text.length
          break
        }
        const [occurrence = 0, count = 0, index = 0] = text.slice(i + 1, mid).split(':').map(Number)
        i = mid + 1
        if (plain) out.push(plain)
        plain = ''
        out.push({ occurrence, count, index, parts: read() })
        continue
      }
      plain += ch
      i++
    }
    if (plain) out.push(plain)
    return out
  }
  return read()
}

export interface ResolveResult {
  text: string
  missing: string[]
}

const TOKEN = /<([^<>\n]+)>/g
const MAX_DEPTH = 10

export function fragmentLines(content: string): string[] {
  return content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
}

export function resolveFragments(text: string, src: FragmentSource): ResolveResult {
  const random = src.random ?? Math.random
  const missing = new Set<string>()

  let occurrence = 0
  /** One random choice: its index, and the text wrapped in pick markers when asked. */
  const choose = (list: string[], depth: number): string => {
    const k = occurrence++
    const n = list.length
    const raw = src.choose ? src.choose(k, n) : Math.floor(random() * n)
    const index = Math.max(0, Math.min(n - 1, Number.isFinite(raw) ? Math.floor(raw) : 0))
    const text = expand(list[index]!, depth + 1)
    return src.mark ? `${PICK_OPEN}${k}:${n}:${index}${PICK_MID}${text}${PICK_CLOSE}` : text
  }

  const expand = (input: string, depth: number): string =>
    input.replace(TOKEN, (whole, inner: string) => {
      if (depth >= MAX_DEPTH) return whole
      const body = inner.trim()
      if (body.includes('|')) {
        const options = body.split('|').map((s) => s.trim())
        return choose(options, depth)
      }
      const sequential = body.startsWith('*')
      const name = (sequential ? body.slice(1) : body).trim()
      const content = src.contents.get(name.toLowerCase())
      if (content === undefined) {
        missing.add(name)
        return whole
      }
      const lines = fragmentLines(content)
      if (lines.length === 0) return ''
      if (!sequential && lines.length > 1) return choose(lines, depth)
      const line = sequential ? lines[src.nextIndex(name.toLowerCase()) % lines.length]! : lines[0]!
      return expand(line, depth + 1)
    })

  return { text: expand(text, 0), missing: [...missing] }
}
