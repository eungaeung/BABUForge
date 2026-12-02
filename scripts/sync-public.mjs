// Copies the public part of this repository into the public repository's working folder.
//
// Development happens in this (private) repository, which also holds planning notes and screenshots
// of other programs. The public repository (eungaeung/BABUForge) gets only the files git tracks
// here, minus PRIVATE below, and keeps its own history: one commit per sync.
//
//   node scripts/sync-public.mjs                       copy only, then show what changed
//   node scripts/sync-public.mjs --commit "message"    copy and commit in the public folder
//   node scripts/sync-public.mjs --commit "..." --push  copy, commit and push
//
// The public folder is BABU_PUBLIC_DIR, or .public inside this repository (ignored by git here). It must be a
// git repository whose user.email is a GitHub noreply address, so no private address is published.
// The sync stops before copying anything if a file contains a private detail (see secretsIn).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Paths that stay private: planning notes, other programs' screenshots, internal notes. */
const PRIVATE = ['feature-inventory/', 'docs/MVP.md']

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const target = resolve(process.env.BABU_PUBLIC_DIR ?? join(root, '.public'))
const args = process.argv.slice(2)
const commitAt = args.indexOf('--commit')
const message = commitAt >= 0 ? args[commitAt + 1] : null
if (commitAt >= 0 && !message) throw new Error('--commit needs a message')
const push = args.includes('--push')

const git = (cwd, gitArgs) => execFileSync('git', gitArgs, { cwd, encoding: 'utf8' })
const optional = (cwd, gitArgs) => {
  try {
    return git(cwd, gitArgs).trim()
  } catch {
    return ''
  }
}

if (!existsSync(join(target, '.git'))) throw new Error(`${target} is not a git repository; clone the public repository there first`)
const publicEmail = optional(target, ['config', 'user.email'])
if (!/@users\.noreply\.github\.com$/.test(publicEmail)) {
  throw new Error(`user.email in ${target} is "${publicEmail}"; set it to your GitHub noreply address so commits do not publish your email`)
}

// Only files git tracks (a new file needs `git add` first), as they are in the working folder.
// Untracked files are never copied: a backup or a test output lying around must not be published.
const files = git(root, ['ls-files', '-z', '--cached'])
  .split('\0')
  .filter((f) => f && existsSync(join(root, f)) && !PRIVATE.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)))
const untracked = git(root, ['ls-files', '-z', '--others', '--exclude-standard']).split('\0').filter(Boolean)
if (untracked.length) console.log(`not copied, git does not track them:\n  ${untracked.join('\n  ')}`)

/** Details of this PC and this person that must not reach the public repository. */
function secretsIn(text) {
  const words = [optional(root, ['config', 'user.email']), homedir(), dirname(root)]
    .filter((w) => w.length > 3)
    .flatMap((w) => [w, w.replace(/\\/g, '/'), w.replace(/\\/g, '\\\\')])
  const found = words.filter((w) => text.toLowerCase().includes(w.toLowerCase()))
  // NovelAI persistent tokens and GitHub tokens. Short made-up ones in tests are fine.
  if (/pst-[A-Za-z0-9_-]{40,}|gh[opsu]_[A-Za-z0-9]{30,}/.test(text)) found.push('a token')
  return found
}

const problems = []
for (const f of files) {
  const bytes = readFileSync(join(root, f))
  if (bytes.includes(0)) continue // binary
  for (const s of secretsIn(bytes.toString('utf8'))) problems.push(`${f}: contains ${s === 'a token' ? s : JSON.stringify(s)}`)
}
if (problems.length) throw new Error(`not syncing, private details found:\n${problems.join('\n')}`)

let changed = 0
for (const f of files) {
  const from = readFileSync(join(root, f))
  const to = join(target, f)
  if (existsSync(to) && readFileSync(to).equals(from)) continue
  mkdirSync(dirname(to), { recursive: true })
  writeFileSync(to, from)
  changed++
}
// Files the public repository tracks that are gone here (deleted, renamed or made private).
const keep = new Set(files)
let removed = 0
for (const f of git(target, ['ls-files', '-z']).split('\0').filter(Boolean)) {
  if (keep.has(f)) continue
  unlinkSync(join(target, f))
  removed++
}
console.log(`synced ${files.length} files to ${target}: ${changed} written, ${removed} removed`)

const status = git(target, ['status', '--porcelain'])
if (!status) {
  console.log('the public repository already matches')
} else if (message) {
  git(target, ['add', '-A'])
  git(target, ['commit', '-q', '-m', message])
  console.log(`committed: ${git(target, ['log', '-1', '--format=%h %s']).trim()}`)
} else {
  console.log(status)
}
if (push) execFileSync('git', ['push', 'origin', 'HEAD'], { cwd: target, stdio: 'inherit' })
