import type { Hono } from 'hono'
import type { Core } from './core'
import { cancelPendingRestore, createBackup, hasPendingRestore, stageRestore } from './backup'
import { diagnostics } from './diagnostics'

/** Backup of the app data (database, references, vibes, masks) and restore on the next start. */
export function backupRoutes(app: Hono, core: Core): void {
  app.post('/api/backup/export', async (c) => {
    if (!core.desktop) return c.json({ error: '이 환경에서는 저장 창을 열 수 없습니다' }, 400)
    const data = await createBackup(core.db, core.dataDir, core.version)
    const d = new Date()
    const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`
    const saved = await core.desktop.saveBytes(`BABUForge-백업-${stamp}.zip`, data, { name: 'BABUForge 백업', extensions: ['zip'] })
    return c.json({ saved, bytes: data.length })
  })

  app.get('/api/backup/pending', (c) => c.json({ pending: hasPendingRestore(core.dataDir) }))

  app.post('/api/backup/restore', async (c) => {
    try {
      const m = await stageRestore(new Uint8Array(await c.req.arrayBuffer()), core.dataDir)
      return c.json({ pending: true, createdAt: m.createdAt, version: m.version })
    } catch (err) {
      return c.json({ error: (err as Error).message }, 400)
    }
  })

  app.delete('/api/backup/pending', (c) => {
    cancelPendingRestore(core.dataDir)
    return c.json({ pending: false })
  })

  app.post('/api/diagnostics/export', async (c) => {
    if (!core.desktop) return c.json({ error: '이 환경에서는 저장 창을 열 수 없습니다' }, 400)
    const data = new TextEncoder().encode(JSON.stringify(diagnostics(core, core.errors), null, 2))
    const saved = await core.desktop.saveBytes(`BABUForge-진단-${new Date().toISOString().slice(0, 10)}.json`, data, { name: 'JSON', extensions: ['json'] })
    return c.json({ saved })
  })

  app.post('/api/app/relaunch', (c) => {
    if (!core.desktop) return c.json({ error: '다시 시작할 수 없습니다' }, 400)
    setTimeout(() => core.desktop!.relaunch(), 200)
    return c.json({ ok: true })
  })
}
