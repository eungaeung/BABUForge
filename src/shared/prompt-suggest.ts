/** Autocomplete and token count types shared by the core and the renderer. */

export interface TagSuggestion {
  /** Prompt form (spaces, not underscores). */
  tag: string
  /** Danbooru category: 0 general, 1 artist, 3 copyright, 4 character, 5 meta. */
  category: number
  /** Number of Danbooru posts with the tag. */
  count: number
  /** The alias the query matched, when it matched an alias rather than the tag. */
  alias?: string
}

export interface FragmentSuggestion {
  name: string
  /** First line of the fragment, as a hint. */
  preview: string
  lines: number
}

export interface TokenCount {
  tokenizer: 't5' | 'qwen'
  /** Model limit for base prompt plus all character prompts. */
  limit: number
  /** Base prompt as sent (quality tags and scene line included). */
  base: number
  /** Each enabled character prompt, in order. */
  characters: number[]
  /** Base plus characters; this is what the limit applies to. */
  total: number
  negative: number
  /** The text that would be sent (random fragments show their first option). */
  texts: { base: string; characters: string[]; negative: string; characterNegatives: string[] }
}

export const TAG_CATEGORY_LABEL: Record<number, string> = {
  0: '일반',
  1: '작가',
  3: '작품',
  4: '캐릭터',
  5: '메타'
}

/**
 * The part of the prompt being typed at `caret`: a fragment name after an open `<`, or the tag
 * since the last separator (comma, newline, `|`, weight syntax, braces).
 */
export function currentWord(text: string, caret: number): { kind: 'tag' | 'fragment'; start: number; query: string } | null {
  const before = text.slice(0, caret)
  const lineStart = before.lastIndexOf('\n') + 1
  const line = before.slice(lineStart)
  if (line.trimStart().startsWith('#')) return null
  const open = line.lastIndexOf('<')
  if (open >= 0 && !line.slice(open).includes('>')) {
    const inner = line.slice(open + 1)
    if (inner.includes('|')) return null
    const star = inner.startsWith('*') ? 1 : 0
    return { kind: 'fragment', start: lineStart + open + 1 + star, query: inner.slice(star) }
  }
  // Separators: , | :: { } [ ] ( ) and a leading weight number like `1.2::`.
  const m = /(?:^|[,|{}[\]()]|::)\s*(?:-?\d+(?:\.\d+)?::)?\s*([^,|{}[\]()]*)$/.exec(line)
  if (!m) return null
  const word = m[1]!
  if (word.includes('::')) return null
  const query = word.replace(/^\s+/, '')
  if (!query || /^-?[\d.]+$/.test(query)) return null
  return { kind: 'tag', start: caret - query.length, query }
}

/** "8.3M", "12k", "950". */
export function shortCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${n >= 100_000 ? Math.round(n / 1000) : (n / 1000).toFixed(1)}k`
  return String(n)
}
