import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Core } from './core'
import { transaction } from './db'
import { presetKey } from './scenes'
import { plainPng } from './vibes'
import type { TreeRepo } from './tree-repo'
import { FOLDER_COLORS, type FolderColor } from '@shared/tree'
import { newBlock, sanitizeWorkspace, type Workspace } from '@shared/workspace'
import { safeDirName } from '@shared/scenes'
import { sanitizeRefSettings } from '@shared/references'
import { sanitizeParams } from '@shared/nai/params'
import type { EaeFolderCheck, Nais3ImportOptions, Nais3ImportReport, Nais3Summary } from '@shared/nais3-import'
import { defaultEaeDbPath, readEaeSceneFolders, type EaeFolder } from './eae-folders'

/**
 * Reads the JSON backup that NAIS3 and NAIS3 EAE write from Settings › Storage.
 * Shape: { _app: "NAIS3", _version: 1, mainParams: "<json>", tables: { character_folders, … } }.
 *
 * Mapping:
 * - character_folders / character_prompts → character tree (nesting via parent_id kept)
 * - fragment_folders / fragments → fragment tree (a name that exists here is skipped)
 * - mainParams → Main workspace (one "메인" block); character_prompts.enabled → characters on
 * - scene_presets → scene preset tree. Presets carry only a folder number; the backup has no
 *   folder names, so each number becomes a folder "NAIS3 폴더 N". Each preset gets a copy of the
 *   imported Main workspace, because NAIS3 scenes are built on the Main prompt.
 * - gen_scenes → scenes (prompt, negative, size when it differs, reservation, scene-only characters)
 * - charref_images → reference items, image saved under the data folder
 * - vibe_folders / vibe_images → vibe tree (image, strength, information extracted). Their encodings
 *   are left out: the backup does not say which model they are for.
 * - prompt_presets: not supported, reported as skipped
 * Image files are not in the backup and are not imported.
 */

type Row = Record<string, unknown>

interface Backup {
  _app?: unknown
  mainParams?: unknown
  tables?: Record<string, unknown>
}

const rows = (b: Backup, name: string): Row[] => {
  const t = b.tables?.[name]
  return Array.isArray(t) ? (t.filter((r) => r && typeof r === 'object') as Row[]) : []
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function parseJson<T>(v: unknown, fallback: T): T {
  if (typeof v !== 'string' || !v) return fallback
  try {
    return JSON.parse(v) as T
  } catch {
    return fallback
  }
}

export function checkBackup(data: unknown): Backup {
  const b = data as Backup
  if (!b || typeof b !== 'object' || typeof b.tables !== 'object' || b.tables === null) {
    throw new Error('NAIS3 백업 파일이 아닙니다 (tables 항목이 없음)')
  }
  if (typeof b._app === 'string' && !/^NAIS/i.test(b._app)) throw new Error(`NAIS3 백업이 아닙니다: ${b._app}`)
  return b
}

export function summarizeNais3(core: Core, data: unknown): Nais3Summary {
  const b = checkBackup(data)
  const presets = rows(b, 'scene_presets')
  const scenes = rows(b, 'gen_scenes')
  return {
    app: str(b._app) || 'NAIS3',
    characters: rows(b, 'character_prompts').length,
    characterFolders: rows(b, 'character_folders').length,
    fragments: rows(b, 'fragments').length,
    fragmentFolders: rows(b, 'fragment_folders').length,
    presets: presets.length,
    presetFolders: new Set(presets.map((p) => num(p.folder_id)).filter((x) => x !== null)).size,
    scenes: scenes.length,
    reservedScenes: scenes.filter((s) => (num(s.reserve_count) ?? 0) > 0).length,
    references: rows(b, 'charref_images').length,
    promptPresets: rows(b, 'prompt_presets').length,
    vibes: rows(b, 'vibe_images').length,
    vibeFolders: rows(b, 'vibe_folders').length,
    hasMain: typeof b.mainParams === 'string' && b.mainParams.length > 2,
    fragmentConflicts: rows(b, 'fragments')
      .map((f) => str(f.name))
      .filter((n) => n && core.fragments.byName(n) !== null)
  }
}

export function checkEaeFolders(data: unknown, path: string): EaeFolderCheck {
  const b = checkBackup(data)
  const file = path.trim() || defaultEaeDbPath() || ''
  const used = [...new Set(rows(b, 'scene_presets').map((p) => num(p.folder_id)).filter((x): x is number => x !== null))]
  try {
    const folders = readEaeSceneFolders(file)
    const known = new Set(folders.map((f) => f.id))
    const missing = used.filter((id) => !known.has(id))
    return { path: file, ok: true, folders: folders.length, matched: used.length - missing.length, missing }
  } catch (err) {
    return { path: file, ok: false, error: (err as Error).message, folders: 0, matched: 0, missing: used }
  }
}

/**
 * Recreates folders and items under one parent in their NAIS3 order. Folders and items share
 * `sort_order` there, so they are interleaved the same way here.
 */
function rebuildTree(
  tree: TreeRepo,
  folders: Row[],
  items: Row[],
  createItem: (item: Row, folderId: number | null) => void
): Map<number, number> {
  const folderMap = new Map<number, number>()
  const known = new Set(folders.map((f) => num(f.id)))
  const parentOf = (f: Row): number | null => {
    const p = num(f.parent_id)
    return p !== null && known.has(p) ? p : null
  }
  const itemParent = (i: Row): number | null => {
    const p = num(i.folder_id)
    return p !== null && known.has(p) ? p : null
  }

  const visit = (oldParent: number | null, newParent: number | null, depth: number): void => {
    if (depth > 50) return
    const children = [
      ...folders.filter((f) => parentOf(f) === oldParent).map((f) => ({ kind: 'folder' as const, row: f })),
      ...items.filter((i) => itemParent(i) === oldParent).map((i) => ({ kind: 'item' as const, row: i }))
    ].sort((a, b) => (num(a.row.sort_order) ?? 0) - (num(b.row.sort_order) ?? 0) || (num(a.row.id) ?? 0) - (num(b.row.id) ?? 0))
    for (const c of children) {
      if (c.kind === 'item') {
        createItem(c.row, newParent)
        continue
      }
      const oldId = num(c.row.id)!
      if (folderMap.has(oldId)) continue
      const created = tree.createFolder(newParent, str(c.row.name) || '폴더')
      const color = str(c.row.color)
      tree.updateFolder(created.id, {
        collapsed: num(c.row.collapsed) === 1,
        ...((FOLDER_COLORS as readonly string[]).includes(color) ? { color: color as FolderColor } : {})
      })
      folderMap.set(oldId, created.id)
      visit(oldId, created.id, depth + 1)
    }
  }
  visit(null, null, 0)
  return folderMap
}

export async function importNais3(core: Core, data: unknown, opts: Nais3ImportOptions): Promise<Nais3ImportReport> {
  const b = checkBackup(data)
  // Read EAE folders before touching our DB, so a bad path fails without changing anything.
  let eaeFolders: EaeFolder[] | null = null
  if (opts.scenes && opts.eaeFolders) {
    eaeFolders = readEaeSceneFolders(opts.eaeDbPath.trim() || defaultEaeDbPath() || '')
  }
  const report: Nais3ImportReport = { characters: 0, fragments: 0, presets: 0, scenes: 0, references: 0, vibes: 0, mainReplaced: false, warnings: [] }
  const written: string[] = []

  // Vibe pictures are converted first, because the transaction below cannot wait for them.
  const vibeRows: Row[] = []
  const vibePngs = new Map<Row, Buffer>()
  for (const r of opts.vibes ? rows(b, 'vibe_images') : []) {
    const image = str(r.__image)
    try {
      if (!image) throw new Error('이미지가 없음')
      vibePngs.set(r, await plainPng(Buffer.from(image, 'base64')))
      vibeRows.push(r)
    } catch {
      report.warnings.push(`바이브 "${str(r.name)}"의 이미지가 없거나 읽을 수 없어 건너뜀`)
    }
  }

  try {
    transaction(core.db, () => {
      // ---- characters ----
      const charMap = new Map<number, number>()
      if (opts.characters) {
        rebuildTree(core.trees.character, rows(b, 'character_folders'), rows(b, 'character_prompts'), (r, folderId) => {
          const card = core.characters.create({
            folderId,
            name: str(r.name) || '캐릭터',
            prompt: str(r.prompt),
            negativePrompt: str(r.negative_prompt)
          })
          const old = num(r.id)
          if (old !== null) charMap.set(old, card.id)
          report.characters++
        })
      }

      // ---- fragments ----
      if (opts.fragments) {
        const skipped: string[] = []
        rebuildTree(core.trees.fragment, rows(b, 'fragment_folders'), rows(b, 'fragments'), (r, folderId) => {
          const name = str(r.name).trim()
          if (!name) return
          if (core.fragments.byName(name)) {
            skipped.push(name)
            return
          }
          try {
            core.fragments.create({ folderId, name, content: str(r.content) })
            report.fragments++
          } catch (err) {
            report.warnings.push(`조각 "${name}"을 만들지 못했습니다: ${(err as Error).message}`)
          }
        })
        if (skipped.length) report.warnings.push(`이미 같은 이름이 있어 건너뛴 조각 ${skipped.length}개: ${skipped.join(', ')}`)
      }

      // ---- main workspace ----
      const mp = parseJson<Row>(b.mainParams, {})
      const enabledChars = rows(b, 'character_prompts')
        .filter((c) => num(c.enabled) === 1)
        .map((c) => charMap.get(num(c.id) ?? -1))
        .filter((x): x is number => x !== undefined)
      const importedMain: Workspace = sanitizeWorkspace({
        blocks: [newBlock('메인', str(mp.prompt))],
        negativePrompt: str(mp.negativePrompt),
        characterIds: enabledChars,
        params: sanitizeParams({ ...mp, seed: null })
      })
      if (opts.main && Object.keys(mp).length) {
        // Older NAIS3 kept main character prompts inline; turn them into library cards.
        const inline = Array.isArray(mp.characterPrompts) ? (mp.characterPrompts as Row[]) : []
        if (inline.length) {
          const folder = core.trees.character.createFolder(null, 'NAIS3 메인 캐릭터')
          for (const [i, c] of inline.entries()) {
            const card = core.characters.create({
              folderId: folder.id,
              name: `캐릭터 ${i + 1}`,
              prompt: str(c.prompt),
              negativePrompt: str(c.negativePrompt) || str(c.uc)
            })
            if (c.enabled !== false) importedMain.characterIds.push(card.id)
          }
        }
        core.workspaces.put('main', importedMain)
        report.mainReplaced = true
      }

      // ---- scene presets and scenes ----
      if (opts.scenes) {
        const presets = rows(b, 'scene_presets')
        const tree = core.trees.scene_preset
        const base = opts.main ? importedMain : core.workspaces.get('main')
        const presetMap = new Map<number, number>()

        const createPreset = (p: Row, folderId: number | null): void => {
          const ids = parseJson<unknown[]>(p.character_ids, [])
          const presetChars = Array.isArray(ids)
            ? ids.map((x) => (typeof x === 'number' ? charMap.get(x) : undefined)).filter((x): x is number => x !== undefined)
            : []
          const w = num(p.default_width)
          const h = num(p.default_height)
          const ws: Workspace = {
            ...base,
            characterIds: presetChars.length ? presetChars : base.characterIds,
            params: { ...base.params, ...(w && h ? { width: w, height: h } : {}) }
          }
          const created = core.scenes.createPreset(folderId, str(p.name) || '프리셋', ws)
          presetMap.set(num(p.id) ?? -1, created.id)
          report.presets++
        }

        const usedIds = [...new Set(presets.map((p) => num(p.folder_id)).filter((x): x is number => x !== null))]
        if (eaeFolders) {
          // Folders with names and nesting from EAE; presets interleaved by their shared order.
          const known = new Set(eaeFolders.map((f) => f.id))
          const missing = usedIds.filter((id) => !known.has(id)).sort((x, y) => x - y)
          const folderRows: Row[] = eaeFolders.map((f) => ({
            id: f.id,
            parent_id: f.parentId,
            name: f.name,
            sort_order: f.sortOrder,
            collapsed: f.collapsed ? 1 : 0,
            color: f.color
          }))
          // Numbers EAE does not know become top-level placeholder folders after the real ones.
          for (const id of missing) folderRows.push({ id, parent_id: null, name: `NAIS3 폴더 ${id}`, sort_order: 1e9 + id, collapsed: 0, color: null })
          rebuildTree(tree, folderRows, presets, createPreset)
          if (missing.length) report.warnings.push(`NAIS3 앱 데이터에 없는 폴더 번호 ${missing.join(', ')}는 "NAIS3 폴더 N"으로 만들었습니다.`)
        } else {
          const folderMap = new Map<number, number>()
          for (const id of [...usedIds].sort((x, y) => x - y)) folderMap.set(id, tree.createFolder(null, `NAIS3 폴더 ${id}`).id)
          if (usedIds.length) {
            report.warnings.push(
              `백업에 씬 프리셋 폴더 이름이 없어 ${usedIds.length}개 폴더를 "NAIS3 폴더 번호"로 만들었습니다. 이름은 직접 바꿔 주세요 (이미지 폴더도 같이 옮겨집니다).`
            )
          }
          const ordered = [...presets].sort((x, y) => (num(x.sort_order) ?? 0) - (num(y.sort_order) ?? 0) || (num(x.id) ?? 0) - (num(y.id) ?? 0))
          for (const p of ordered) {
            const fid = num(p.folder_id)
            createPreset(p, fid !== null ? (folderMap.get(fid) ?? null) : null)
          }
        }

        // Bulk insert: thousands of scenes, so skip the per-scene helpers.
        const insert = core.db.prepare(
          `INSERT INTO scenes (preset_id, sort_key, name, prompt, negative_prompt, width, height, own_chars_on, own_chars, reserved, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        const byPreset = new Map<number, Row[]>()
        for (const s of rows(b, 'gen_scenes')) {
          const pid = presetMap.get(num(s.preset_id) ?? -1)
          if (pid === undefined) continue
          byPreset.set(pid, [...(byPreset.get(pid) ?? []), s])
        }
        const now = Date.now()
        for (const [pid, list] of byPreset) {
          const ws = core.workspaces.get(presetKey(pid))
          list.sort((x, y) => (num(x.sort_order) ?? 0) - (num(y.sort_order) ?? 0) || (num(x.id) ?? 0) - (num(y.id) ?? 0))
          // Scene names must be unique inside a preset (each is a folder); later duplicates get " 2", " 3"…
          const used = new Set<string>()
          const uniqueName = (raw: string): string => {
            let n = raw
            for (let k = 2; used.has(safeDirName(n).toLowerCase()); k++) n = `${raw} ${k}`
            used.add(safeDirName(n).toLowerCase())
            return n
          }
          list.forEach((s, i) => {
            const w = num(s.width)
            const h = num(s.height)
            const override = w && h && (w !== ws.params.width || h !== ws.params.height)
            const own = parseJson<Row[]>(s.characters_json, [])
            const ownChars = (Array.isArray(own) ? own : []).map((c, j) => ({
              name: str(c.name) || `캐릭터 ${j + 1}`,
              prompt: str(c.prompt),
              negativePrompt: str(c.negativePrompt) || str(c.uc),
              enabled: c.enabled !== false
            }))
            insert.run(
              pid,
              i,
              uniqueName(str(s.name) || `씬 ${i + 1}`),
              str(s.prompt),
              str(s.negative_prompt),
              override ? w : null,
              override ? h : null,
              num(s.char_override) === 1 ? 1 : 0,
              JSON.stringify(ownChars),
              Math.max(0, Math.min(9999, num(s.reserve_count) ?? 0)),
              now,
              now
            )
            report.scenes++
          })
        }
      }

      // ---- references ----
      if (opts.references) {
        const refs = rows(b, 'charref_images')
        if (refs.length) {
          const dir = join(core.dataDir, 'refs')
          mkdirSync(dir, { recursive: true })
          const insert = core.db.prepare(
            'INSERT INTO refs (folder_id, sort_key, name, image_path, settings, created_at, updated_at) VALUES (NULL, ?, ?, ?, ?, ?, ?)'
          )
          for (const r of refs) {
            const image = str(r.__image)
            if (!image) {
              report.warnings.push(`레퍼런스 "${str(r.name)}"에 이미지가 없어 건너뜀`)
              continue
            }
            const file = join(dir, `${randomUUID()}.png`)
            writeFileSync(file, Buffer.from(image, 'base64'))
            written.push(file)
            insert.run(
              core.trees.reference.nextKey(null),
              str(r.name) || '레퍼런스',
              file,
              JSON.stringify(sanitizeRefSettings({ type: str(r.ref_type), strength: num(r.strength) ?? undefined, fidelity: num(r.fidelity) ?? undefined })),
              Date.now(),
              Date.now()
            )
            report.references++
          }
        }
      }

      // ---- vibes ----
      if (vibeRows.length) {
        rebuildTree(core.trees.vibe, rows(b, 'vibe_folders'), vibeRows, (r, folderId) => {
          const item = core.vibes.add(folderId, str(r.name), vibePngs.get(r)!, { strength: num(r.strength), infoExtracted: num(r.info_extracted) })
          written.push(core.vibes.imagePath(item.id)!)
          report.vibes++
        })
      }
    })
  } catch (err) {
    // The DB rolled back; remove reference and vibe images written before the failure.
    for (const f of written) rmSync(f, { force: true })
    throw err
  }

  const promptPresets = rows(b, 'prompt_presets').length
  if (promptPresets) report.warnings.push(`프롬프트 프리셋 ${promptPresets}개는 가져오지 않고 건너뛰었습니다.`)
  if (report.vibes) report.warnings.push('바이브의 인코딩은 어느 모델용인지 기록이 없어 가져오지 않았습니다. 처음 쓸 때 다시 인코딩합니다(한 개에 2 Anlas).')
  if (opts.scenes && report.scenes) report.warnings.push('씬 이미지 파일은 백업에 들어 있지 않아 가져오지 않았습니다.')

  // Presets and scenes get their folders right away, like ones made in the app.
  if (opts.scenes) core.scenes.ensureDirs()
  for (const kind of ['character', 'fragment', 'reference', 'vibe', 'scene_preset'] as const) core.treeChanged(kind)
  return report
}
