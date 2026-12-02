import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * NAIS3 EAE keeps scene preset folders in its own DB (table `scene_preset_folders`), but its JSON
 * backup leaves them out. This reads that table so an import can restore folder names and nesting.
 * The file is opened read-only and closed right away; nothing is ever written to it.
 */

export interface EaeFolder {
  id: number
  parentId: number | null
  name: string
  sortOrder: number
  collapsed: boolean
  color: string | null
}

/** Where NAIS3 EAE keeps its DB on Windows: %APPDATA%\NAIS3 EAE\nais3.db */
export function defaultEaeDbPath(): string | null {
  const appData = process.env['APPDATA']
  return appData ? join(appData, 'NAIS3 EAE', 'nais3.db') : null
}

export function readEaeSceneFolders(path: string): EaeFolder[] {
  if (!existsSync(path)) throw new Error(`NAIS3 데이터 파일을 찾지 못했습니다: ${path}`)
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'scene_preset_folders'").get()
    if (!has) throw new Error('이 파일에는 씬 프리셋 폴더 표가 없습니다 (폴더 기능이 없는 NAIS3이거나 오래된 버전)')
    const rows = db.prepare('SELECT id, parent_id, name, sort_order, collapsed, color FROM scene_preset_folders').all() as {
      id: number
      parent_id: number | null
      name: string
      sort_order: number
      collapsed: number
      color: string | null
    }[]
    return rows.map((r) => ({
      id: r.id,
      parentId: r.parent_id,
      name: r.name,
      sortOrder: r.sort_order,
      collapsed: r.collapsed === 1,
      color: r.color
    }))
  } finally {
    db.close()
  }
}
