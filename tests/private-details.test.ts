import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'

// This repository is public. Nothing git tracks may hold the developer's email address, a path of
// their PC or a real token; planning notes and backups stay in ignored folders (.gitignore).
const root = join(__dirname, '..')
const git = (args: string[]): string => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  } catch {
    return ''
  }
}
const tracked = git(['ls-files', '-z']).split('\0').filter((f) => f && existsSync(join(root, f)))

it.skipIf(tracked.length === 0)('publishes no private details', () => {
  const email = git(['config', '--global', 'user.email']).trim()
  const words = [email, homedir(), dirname(root)]
    .filter((w) => w.length > 3)
    .flatMap((w) => [w, w.replace(/\\/g, '/'), w.replace(/\\/g, '\\\\')])
    .map((w) => w.toLowerCase())
  const found: string[] = []
  for (const f of tracked) {
    const bytes = readFileSync(join(root, f))
    if (bytes.includes(0)) continue // binary
    const text = bytes.toString('utf8')
    const lower = text.toLowerCase()
    for (const w of words) if (lower.includes(w)) found.push(`${f}: ${w}`)
    // NovelAI persistent tokens and GitHub tokens. Short made-up ones in tests are fine.
    if (/pst-[A-Za-z0-9_-]{40,}|gh[opsu]_[A-Za-z0-9]{30,}/.test(text)) found.push(`${f}: a token`)
  }
  expect(found).toEqual([])
})
