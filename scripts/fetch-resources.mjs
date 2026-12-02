// Downloads the bundled tokenizer files at pinned revisions, checks their SHA-256 and writes them
// gzip-compressed into resources/. Run with: node scripts/fetch-resources.mjs
// The Danbooru tag list is built separately from Danbooru's API: scripts/fetch-danbooru-tags.mjs
// The app never downloads these at run time and never sends prompt text anywhere to count tokens.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources')

const QWEN = 'https://huggingface.co/Qwen/Qwen3.5-9B/resolve/c202236235762e1c871ad0ccb60c8ee5ba337b9a'
const T5 = 'https://huggingface.co/google-t5/t5-base/resolve/a9723ea7f1b39c1eae772870f3b547bf6ef7e6c1'

const FILES = [
  { url: `${QWEN}/tokenizer.json`, out: 'tokenizers/qwen35/tokenizer.json.gz', sha256: '5f9e4d4901a92b997e463c1f46055088b6cca5ca61a6522d1b9f64c4bb81cb42' },
  { url: `${QWEN}/tokenizer_config.json`, out: 'tokenizers/qwen35/tokenizer_config.json.gz', sha256: '316230d6a809701f4db5ea8f8fc862bc3a6f3229c937c174e674ff3ca0a64ac8' },
  { url: `${T5}/tokenizer.json`, out: 'tokenizers/t5/tokenizer.json.gz', sha256: 'd2acde0d8d71dd30a711834b07781b9c89feaac33fd332f60507699282740066' },
  { url: 'https://www.apache.org/licenses/LICENSE-2.0.txt', out: 'licenses/Apache-2.0.txt', raw: true }
]

for (const f of FILES) {
  const res = await fetch(f.url)
  if (!res.ok) throw new Error(`${f.url}: HTTP ${res.status}`)
  const data = Buffer.from(await res.arrayBuffer())
  const hash = createHash('sha256').update(data).digest('hex')
  if (f.sha256 && hash !== f.sha256) throw new Error(`${f.url}: SHA-256 ${hash} does not match ${f.sha256}`)
  const out = join(root, f.out)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, f.raw ? data : gzipSync(data, { level: 9 }))
  console.log(`${f.out}  ${(data.length / 1024).toFixed(0)} KiB  sha256 ${hash}`)
}
