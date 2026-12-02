import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { TagSuggestion } from '@shared/prompt-suggest'

interface TagEntry {
  /** Danbooru form, lower case with underscores. */
  key: string
  category: number
  count: number
  aliases: string[]
}

/** Prompt form of a Danbooru tag: underscores become spaces, except in short emoticons like `^_^`. */
export function promptForm(tag: string): string {
  return tag.length > 3 && /[a-z0-9]/i.test(tag) ? tag.replace(/_/g, ' ') : tag
}

/** Lookup form of what the user typed. */
export function tagKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, '_')
}

/** Parses the tag CSV: `tag,category,count,"alias1,alias2"`. */
export function parseTagCsv(csv: string): TagEntry[] {
  const out: TagEntry[] = []
  for (const line of csv.split('\n')) {
    if (!line) continue
    const m = /^((?:"[^"]*")|[^,]*),(\d+),(\d+),?(?:"([^"]*)"|([^\r]*))?\r?$/.exec(line)
    if (!m) continue
    const key = m[1]!.replace(/^"|"$/g, '')
    const aliasText = m[4] ?? m[5] ?? ''
    out.push({ key, category: Number(m[2]), count: Number(m[3]), aliases: aliasText ? aliasText.split(',').filter(Boolean) : [] })
  }
  return out.sort((a, b) => b.count - a.count)
}

/** Danbooru tag autocomplete over the bundled list (see resources/NOTICE.md). Loaded on first use. */
export class TagIndex {
  private entries: TagEntry[] | null = null

  constructor(private readonly load: () => string) {}

  static fromResources(resourcesDir: string): TagIndex {
    return new TagIndex(() => gunzipSync(readFileSync(join(resourcesDir, 'tags', 'danbooru.csv.gz'))).toString('utf8'))
  }

  private all(): TagEntry[] {
    this.entries ??= parseTagCsv(this.load())
    return this.entries
  }

  /**
   * Tags for what the user is typing, most used first: tags that start with it, then aliases
   * that start with it, then tags that contain it.
   */
  suggest(query: string, limit = 12): TagSuggestion[] {
    const q = tagKey(query)
    if (!q) return []
    const out: TagSuggestion[] = []
    const seen = new Set<string>()
    const add = (e: TagEntry, alias?: string): boolean => {
      if (seen.has(e.key)) return out.length >= limit
      seen.add(e.key)
      out.push({ tag: promptForm(e.key), category: e.category, count: e.count, ...(alias ? { alias: promptForm(alias) } : {}) })
      return out.length >= limit
    }
    const all = this.all()
    for (const e of all) if (e.key.startsWith(q) && add(e)) return out
    for (const e of all) {
      const alias = e.aliases.find((a) => a.startsWith(q))
      if (alias && add(e, alias)) return out
    }
    if (q.length >= 3) for (const e of all) if (e.key.includes(q) && add(e)) return out
    return out
  }
}
