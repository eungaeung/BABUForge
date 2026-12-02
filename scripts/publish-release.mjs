// Publishes a built version to the public repository with the GitHub CLI.
// Run after `electron-builder --publish never` (npm run release does both).
//
// 1. scripts/sync-public.mjs copies the public part of the code into the public repository's folder,
//    commits "Release <version>" there and pushes it.
// 2. The installer, its blockmap and latest.yml go to a GitHub Release "v<version>" of the public
//    repository, tagged at that commit. Installed apps read latest.yml from there (electron-builder.yml
//    `publish`) without a token.
// 3. The same files also go to each BRIDGE repository: versions up to 0.3.0 look for updates there.
//    Once they update, the new app looks in the public repository instead.
//
// electron-builder's own GitHub publisher tags this private repository's commit, which does not exist
// in the public repository, so gh is used instead.
// The release notes are the "## <version>" part of CHANGELOG.md; the app shows them when it has
// downloaded the update.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Older release repositories that installed apps may still read. */
const BRIDGE = ['eungaeung/BABUForge-releases']

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { version, productName } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const builder = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
const owner = /owner:\s*(\S+)/.exec(builder)?.[1]
const repo = /repo:\s*(\S+)/.exec(builder)?.[1]
if (!owner || !repo) throw new Error('publish.owner / publish.repo missing in electron-builder.yml')

// The same rule as `changelogSection` in src/shared/release-notes.ts.
const notesFor = (changelog, v) => {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n')
  const start = lines.findIndex((l) => l.trim() === `## ${v}`)
  if (start < 0) return null
  const next = lines.findIndex((l, i) => i > start && /^## /.test(l))
  return lines.slice(start + 1, next < 0 ? undefined : next).join('\n').trim() || null
}
const notes = notesFor(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version)
if (!notes) throw new Error(`CHANGELOG.md has no "## ${version}" section; write what changed there first`)

const dist = join(root, 'dist')
const files = [`${productName}-Setup-${version}.exe`, `${productName}-Setup-${version}.exe.blockmap`, 'latest.yml'].map((f) => join(dist, f))
for (const f of files) if (!existsSync(f)) throw new Error(`missing build output: ${f}`)
if (!readFileSync(join(dist, 'latest.yml'), 'utf8').includes(`version: ${version}`)) throw new Error('dist/latest.yml is not for this version; build again')

const gh = existsSync('C:/Program Files/GitHub CLI/gh.exe') ? 'C:/Program Files/GitHub CLI/gh.exe' : 'gh'
const tag = `v${version}`
const run = (args) => execFileSync(gh, args, { stdio: 'inherit' })

// The code first, so the release's tag points at the code it was built from.
execFileSync(process.execPath, [join(root, 'scripts', 'sync-public.mjs'), '--commit', `Release ${version}`, '--push'], { stdio: 'inherit' })
const publicDir = resolve(process.env.BABU_PUBLIC_DIR ?? join(root, '.public'))
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: publicDir, encoding: 'utf8' }).trim()

function publish(target, at) {
  let exists = true
  try {
    execFileSync(gh, ['release', 'view', tag, '-R', target], { stdio: 'ignore' })
  } catch {
    exists = false
  }
  if (exists) {
    run(['release', 'upload', tag, ...files, '--clobber', '-R', target])
    run(['release', 'edit', tag, '-R', target, '--notes', notes])
  } else {
    run(['release', 'create', tag, ...files, '-R', target, '--title', version, '--notes', notes, ...(at ? ['--target', at] : [])])
  }
  console.log(`published ${tag} to ${target}`)
}

publish(`${owner}/${repo}`, commit)
// The bridge repositories hold releases only; their tag goes on their own default branch.
for (const target of BRIDGE) publish(target, null)
