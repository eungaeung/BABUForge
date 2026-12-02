import type { Hono } from 'hono'
import type { Core } from './core'
import { TreeError } from './tree-repo'
import { fragmentLines } from '@shared/fragments'
import { TREE_KINDS, type DropPosition, type FolderColor, type NodeRef, type TreeKind } from '@shared/tree'

const isKind = (k: string): k is TreeKind => (TREE_KINDS as string[]).includes(k)
const isRef = (v: unknown): v is NodeRef =>
  !!v &&
  typeof v === 'object' &&
  ['folder', 'item'].includes((v as NodeRef).type) &&
  Number.isInteger((v as NodeRef).id)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)
const folderIdOf = (v: unknown): number | null => (Number.isInteger(v) ? (v as number) : null)

/** Folder trees and the character / fragment libraries. */
export function libraryRoutes(app: Hono, core: Core): void {
  const changed = (kind: TreeKind): void => core.treeChanged(kind)

  // Tree and library errors are the user's mistake (bad name, bad move), not a server fault.
  const guard = async <T>(fn: () => T | Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
    try {
      return { ok: true, value: await fn() }
    } catch (err) {
      if (err instanceof TreeError) return { ok: false, error: err.message }
      throw err
    }
  }

  app.get('/api/tree/:kind', (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const data = core.trees[kind].data()
    if (kind === 'character') {
      const thumbs = core.characters.imageTokens()
      data.items = data.items.map((i) => (thumbs.has(i.id) ? { ...i, thumb: thumbs.get(i.id)! } : i))
    } else if (kind === 'fragment') {
      data.items = data.items.map((i) => ({ ...i, lines: fragmentLines(core.fragments.get(i.id)?.content ?? '').length }))
    }
    return c.json(data)
  })

  app.post('/api/tree/:kind/folders', async (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const body = (await c.req.json()) as { parentId?: unknown; name?: unknown }
    const r = await guard(() => core.changeTree(kind, () => core.trees[kind].createFolder(folderIdOf(body.parentId), str(body.name) ?? '')))
    if (!r.ok) return c.json({ error: r.error }, 400)
    return c.json(r.value)
  })

  app.patch('/api/tree/:kind/folders/:id', async (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const body = (await c.req.json()) as { name?: unknown; color?: unknown; collapsed?: unknown }
    const r = await guard(() =>
      core.changeTree(kind, () => core.trees[kind].updateFolder(Number(c.req.param('id')), {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(body.color === null || typeof body.color === 'string' ? { color: body.color as FolderColor | null } : {}),
        ...(typeof body.collapsed === 'boolean' ? { collapsed: body.collapsed } : {})
      }))
    )
    if (!r.ok) return c.json({ error: r.error }, 400)
    return c.json(r.value)
  })

  app.delete('/api/tree/:kind/folders/:id', async (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const r = await guard(() => core.changeTree(kind, () => core.trees[kind].deleteFolder(Number(c.req.param('id')))))
    if (!r.ok) return c.json({ error: r.error }, 400)
    return c.json({ ok: true })
  })

  app.post('/api/tree/:kind/move', async (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const body = (await c.req.json()) as { node?: unknown; target?: unknown; position?: unknown }
    const position = body.position as DropPosition
    if (!isRef(body.node) || !(body.target === null || isRef(body.target)) || !['before', 'inside', 'after'].includes(position)) {
      return c.json({ error: 'bad move' }, 400)
    }
    const r = await guard(() => core.changeTree(kind, () => core.trees[kind].move(body.node as NodeRef, body.target as NodeRef | null, position)))
    if (!r.ok) return c.json({ error: r.error }, 400)
    return c.json({ ok: true })
  })

  app.post('/api/tree/:kind/collapse-all', async (c) => {
    const kind = c.req.param('kind')
    if (!isKind(kind)) return c.json({ error: 'bad kind' }, 400)
    const body = (await c.req.json()) as { collapsed?: unknown }
    core.trees[kind].setAllCollapsed(body.collapsed === true)
    changed(kind)
    return c.json({ ok: true })
  })

  // Characters
  app.get('/api/characters/:id', (c) => {
    const card = core.characters.get(Number(c.req.param('id')))
    return card ? c.json(card) : c.json({ error: 'not found' }, 404)
  })
  app.post('/api/characters/batch', async (c) => {
    const body = (await c.req.json()) as { ids?: unknown }
    const ids = Array.isArray(body.ids) ? body.ids.filter((x): x is number => Number.isInteger(x)) : []
    return c.json(core.characters.getMany(ids))
  })
  app.post('/api/characters', async (c) => {
    const b = (await c.req.json()) as Record<string, unknown>
    const r = await guard(() =>
      core.characters.create({
        folderId: folderIdOf(b.folderId),
        name: str(b.name) ?? '',
        prompt: str(b.prompt) ?? '',
        negativePrompt: str(b.negativePrompt) ?? ''
      })
    )
    if (!r.ok) return c.json({ error: r.error }, 400)
    changed('character')
    return c.json(r.value)
  })
  app.put('/api/characters/:id', async (c) => {
    const b = (await c.req.json()) as Record<string, unknown>
    const r = await guard(() =>
      core.characters.update(Number(c.req.param('id')), {
        ...(str(b.name) !== undefined ? { name: str(b.name)! } : {}),
        ...(str(b.prompt) !== undefined ? { prompt: str(b.prompt)! } : {}),
        ...(str(b.negativePrompt) !== undefined ? { negativePrompt: str(b.negativePrompt)! } : {})
      })
    )
    if (!r.ok) return c.json({ error: r.error }, 400)
    changed('character')
    return c.json(r.value)
  })
  app.delete('/api/characters/:id', (c) => {
    core.characters.remove(Number(c.req.param('id')))
    changed('character')
    return c.json({ ok: true })
  })

  // Fragments
  app.get('/api/fragments/:id', (c) => {
    const f = core.fragments.get(Number(c.req.param('id')))
    return f ? c.json(f) : c.json({ error: 'not found' }, 404)
  })
  app.post('/api/fragments', async (c) => {
    const b = (await c.req.json()) as Record<string, unknown>
    const r = await guard(() =>
      core.fragments.create({ folderId: folderIdOf(b.folderId), name: str(b.name) ?? '', content: str(b.content) ?? '' })
    )
    if (!r.ok) return c.json({ error: r.error }, 400)
    changed('fragment')
    return c.json(r.value)
  })
  app.put('/api/fragments/:id', async (c) => {
    const b = (await c.req.json()) as Record<string, unknown>
    const r = await guard(() =>
      core.fragments.update(Number(c.req.param('id')), {
        ...(str(b.name) !== undefined ? { name: str(b.name)! } : {}),
        ...(str(b.content) !== undefined ? { content: str(b.content)! } : {})
      })
    )
    if (!r.ok) return c.json({ error: r.error }, 400)
    changed('fragment')
    return c.json(r.value)
  })
  app.post('/api/fragments/:id/reset', (c) => {
    core.fragments.resetSequence(Number(c.req.param('id')))
    return c.json({ ok: true })
  })
  app.delete('/api/fragments/:id', (c) => {
    core.fragments.remove(Number(c.req.param('id')))
    changed('fragment')
    return c.json({ ok: true })
  })
}
