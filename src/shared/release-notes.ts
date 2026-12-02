export interface NoteBlock {
  kind: 'heading' | 'item' | 'text'
  text: string
}

/**
 * Release notes as one text. The updater gives a text, or one entry per version when several
 * versions are skipped; those get their version as a heading.
 */
export function joinReleaseNotes(notes: unknown): string | undefined {
  if (typeof notes === 'string') return notes
  if (!Array.isArray(notes)) return undefined
  const parts = (notes as { version?: unknown; note?: unknown }[])
    .filter((n) => typeof n?.version === 'string' && typeof n.note === 'string' && hasReleaseNotes(n.note))
    .map((n) => ({ version: n.version as string, note: n.note as string }))
  if (!parts.length) return undefined
  return parts.length === 1 ? parts[0]!.note : parts.map((p) => `<h2>${p.version.replace(/[^\w.-]/g, '')}</h2>${p.note}`).join('')
}

/** Older releases only say "BABUForge 0.2.1", which is not worth showing. */
export function hasReleaseNotes(notes: string | undefined): notes is string {
  const text = (notes ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return text !== '' && !/^BABUForge v?[\d.]+$/.test(text)
}

/** The part of CHANGELOG.md under "## <version>", without that heading. Null when it is missing or empty. */
export function changelogSection(changelog: string, version: string): string | null {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${version}`)
  if (start < 0) return null
  const next = lines.findIndex((l, i) => i > start && /^## /.test(l))
  const text = lines
    .slice(start + 1, next < 0 ? undefined : next)
    .join('\n')
    .trim()
  return text || null
}
