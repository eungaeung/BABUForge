/**
 * V5 "Auto Text": the web client finds quoted phrases in the prompt and repeats them at the end
 * of the first prompt section as `teXt: <phrase>`, so the model renders them as text.
 *
 * Rules mirrored from the web client:
 * - Sections are split by `|`; `||...||` protects a literal `|`. At most 6 sections.
 * - Phrases come from the first base section, then from each enabled character prompt in order.
 * - Quote pairs: "…", “…”, 「…」, '…', ‘…’. A single quote only opens after a boundary.
 * - If most of the collected text is Japanese, each group's order is reversed.
 * - If the user already wrote a `text:` marker anywhere, nothing is added.
 */

const MAX_SECTIONS = 6
const MARKER = 'teXt:'
const USER_MARKER = /(?:^|\s|[,.:[\]{}\n、。])text:(?!:)/i

const PAIRS: Record<string, string> = { '"': '"', '“': '”', '「': '」', "'": "'", '‘': '’' }

const JAPANESE = /[　-〿぀-ゟ゠-ヿ＀-ﾟ一-龯㐀-䶿]/gu

export interface AutoTextCharacter {
  prompt: string
  enabled: boolean
}

/** Splits on `|` outside `||…||` blocks. Extra sections are folded into the last one. */
export function splitSections(prompt: string): string[] {
  const sections: string[] = []
  let current = ''
  let inEscape = false
  for (let i = 0; i < prompt.length; i++) {
    if (prompt[i] === '|' && prompt[i + 1] === '|') {
      inEscape = !inEscape
      current += '||'
      i++
      continue
    }
    if (prompt[i] === '|' && !inEscape) {
      sections.push(current)
      current = ''
      continue
    }
    current += prompt[i]
  }
  sections.push(current)
  if (sections.length <= MAX_SECTIONS) return sections
  return [...sections.slice(0, MAX_SECTIONS - 1), sections.slice(MAX_SECTIONS - 1).join('|')]
}

const isWordChar = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}]/u.test(c)
const isBoundary = (c: string | undefined): boolean => c === undefined || /[\s,.]/.test(c)

export function quotedPhrases(text: string): string[] {
  const found: string[] = []
  let i = 0
  while (i < text.length) {
    const open = text[i]!
    const close = PAIRS[open]
    if (close === undefined || (open === "'" && !isBoundary(text[i - 1]))) {
      i++
      continue
    }
    // An apostrophe followed by a letter (don't, it’s) is not a closing quote.
    const apostrophe = close === "'" || close === '’'
    let j = i + 1
    while (j < text.length && (text[j] !== close || (apostrophe && isWordChar(text[j + 1])))) j++
    if (j >= text.length) {
      i++
      continue
    }
    const phrase = text.slice(i + 1, j).trim()
    if (phrase) found.push(phrase)
    i = j + 1
  }
  return found
}

function mostlyJapanese(text: string): boolean {
  const n = text.match(JAPANESE)?.length ?? 0
  return n > 0 && n / text.length > 0.3
}

export function applyAutoText(prompt: string, characters: AutoTextCharacter[]): string {
  const active = characters.filter((c) => c.enabled && c.prompt)
  if (USER_MARKER.test(prompt) || active.some((c) => USER_MARKER.test(c.prompt))) return prompt

  const sections = splitSections(prompt)
  const groups = [quotedPhrases(sections[0] ?? ''), ...active.map((c) => quotedPhrases(c.prompt))]
  if (mostlyJapanese(groups.flat().join(''))) for (const g of groups) g.reverse()
  const phrases = groups.flat()
  if (phrases.length === 0) return prompt

  const block = `${MARKER} ${phrases.join('\n\n')}`
  const head = (sections[0] ?? '').replace(/[\s,]+$/, '')
  sections[0] = head ? `${head}, ${block}` : block
  return sections.join('|')
}
