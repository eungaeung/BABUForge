// Builds resources/tags/danbooru.csv.gz from Danbooru's public API (tags.json + tag_aliases.json).
// Run with: node scripts/fetch-danbooru-tags.mjs [minPostCount=20]
// Output rows: tag,category,post_count,"alias1,alias2" sorted by post count (the format TagIndex reads).
// Requests are paced (one at a time, with a pause) to stay well inside Danbooru's rate limits.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const MIN_POSTS = Number(process.argv[2] ?? 20)
const BASE = 'https://danbooru.donmai.us'
const HEADERS = { 'user-agent': 'BABUForge-tag-list/1.0', accept: 'application/json' }
const PAUSE_MS = 400
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'tags')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function get(path) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(BASE + path, { headers: HEADERS }).catch((e) => ({ ok: false, status: 0, error: e }))
    if (res.ok) return res.json()
    if (attempt >= 6) throw new Error(`${path}: HTTP ${res.status}`)
    await sleep(2000 * attempt)
  }
}

/** Every page of an index, by id cursor (Danbooru caps numbered pages). */
async function* pages(path, label) {
  let before = null
  for (let n = 1; ; n++) {
    const rows = await get(`${path}&limit=1000${before ? `&page=b${before}` : ''}`)
    if (!rows.length) return
    yield rows
    before = rows[rows.length - 1].id
    process.stdout.write(`\r${label}: page ${n}, ${rows.length} rows   `)
    if (rows.length < 1000) return
    await sleep(PAUSE_MS)
  }
}

const tags = new Map()
for await (const rows of pages(`/tags.json?search[post_count]=>=${MIN_POSTS}&search[is_deprecated]=false&only=id,name,category,post_count`, 'tags')) {
  for (const t of rows) tags.set(t.name, { category: t.category, count: t.post_count, aliases: [] })
}
console.log(`\n${tags.size} tags with at least ${MIN_POSTS} posts`)

let aliasCount = 0
for await (const rows of pages('/tag_aliases.json?search[status]=active&only=id,antecedent_name,consequent_name', 'aliases')) {
  for (const a of rows) {
    const t = tags.get(a.consequent_name)
    if (t && a.antecedent_name !== a.consequent_name) {
      t.aliases.push(a.antecedent_name)
      aliasCount++
    }
  }
}
console.log(`\n${aliasCount} aliases kept`)

const quote = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
const lines = [...tags]
  .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
  // Alias names never contain commas; the field is quoted when there are several.
  .map(([name, t]) => `${quote(name)},${t.category},${t.count},${t.aliases.length > 1 ? `"${t.aliases.join(',')}"` : (t.aliases[0] ?? '')}`)
const csv = Buffer.from(lines.join('\n') + '\n', 'utf8')
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'danbooru.csv.gz'), gzipSync(csv, { level: 9 }))
const meta = {
  source: 'danbooru.donmai.us tags.json + tag_aliases.json (public API)',
  pulled: new Date().toISOString().slice(0, 10),
  minPostCount: MIN_POSTS,
  deprecatedRemoved: true,
  tags: tags.size,
  aliases: aliasCount,
  bytes: csv.length
}
writeFileSync(join(out, 'danbooru.json'), JSON.stringify(meta, null, 2) + '\n')
console.log(meta)
