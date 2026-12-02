import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { HELP, type HelpEntry } from '../src/renderer/src/help/content'

const root = join(__dirname, '..', 'src', 'renderer', 'src')
const source = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => readFileSync(join(root, f), 'utf8'))
  .join('\n')

it('has no help that nothing shows', () => {
  // The compiler checks the other direction: elements can only name entries that exist.
  const unused = Object.keys(HELP).filter((id) => {
    if (source.includes(`'${id}'`) || source.includes(`"${id}"`)) return false
    // Names put together from a part, such as help(`param.${id}`).
    return !source.includes(`help(\`${id.split('.')[0]}.\${`)
  })
  expect(unused).toEqual([])
})

it('is short enough to read at a glance', () => {
  for (const [id, e] of Object.entries(HELP) as [string, HelpEntry][]) {
    expect([id, e.title.length > 0 && e.title.length <= 24, e.text.length >= 8 && e.text.length <= 130]).toEqual([id, true, true])
    for (const line of e.how ?? []) expect([id, line.length <= 70]).toEqual([id, true])
  }
})
