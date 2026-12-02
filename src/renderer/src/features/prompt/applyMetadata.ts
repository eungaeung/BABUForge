import type { MetadataField, ParsedMetadata } from '@shared/nai/metadata'
import type { Workspace } from '@shared/workspace'
import { newBlock } from '@shared/workspace'
import { fitResolution } from '@shared/nai/resolution'
import { api } from '../../api'

const IMPORT_FOLDER = '가져온 캐릭터'

/**
 * Applies checked metadata fields to a workspace. Characters become new library cards in the
 * "가져온 캐릭터" folder and are switched on, replacing the current selection.
 */
export async function applyMetadata(
  meta: ParsedMetadata,
  fields: Set<MetadataField>,
  update: (fn: (ws: Workspace) => Workspace) => void
): Promise<void> {
  let characterIds: number[] | undefined
  if (fields.has('characters') && meta.characters?.length) {
    const tree = await api.tree('character')
    const folder =
      tree.folders.find((f) => f.parentId === null && f.name === IMPORT_FOLDER) ?? (await api.createFolder('character', null, IMPORT_FOLDER))
    characterIds = []
    for (const [i, c] of meta.characters.entries()) {
      const name = c.prompt.split(',')[0]?.trim().slice(0, 30) || `캐릭터 ${i + 1}`
      const card = await api.createCharacter({ folderId: folder.id, name, prompt: c.prompt, negativePrompt: c.negativePrompt })
      characterIds.push(card.id)
    }
  }

  update((w) => {
    const p = { ...w.params }
    const has = (f: MetadataField): boolean => fields.has(f) && meta[f] !== undefined
    if (has('model')) p.model = meta.model!
    if (fields.has('width') && meta.width && meta.height) Object.assign(p, fitResolution(meta.width, meta.height))
    if (has('seed')) p.seed = meta.seed!
    if (has('steps')) p.steps = meta.steps!
    if (has('cfgScale')) p.cfgScale = meta.cfgScale!
    if (has('cfgRescale')) p.cfgRescale = meta.cfgRescale!
    if (has('sampler')) p.sampler = meta.sampler!
    if (has('noiseSchedule')) p.noiseSchedule = meta.noiseSchedule!
    if (has('ucPreset')) p.ucPreset = meta.ucPreset!
    if (has('qualityToggle')) p.qualityToggle = meta.qualityToggle!
    return {
      ...w,
      params: p,
      ...(has('prompt') ? { blocks: [newBlock('메인', meta.prompt!)] } : {}),
      ...(has('negativePrompt') ? { negativePrompt: meta.negativePrompt! } : {}),
      ...(characterIds ? { characterIds } : {})
    }
  })
}
