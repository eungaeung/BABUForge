import type { Workspace } from '@shared/workspace'
import { api } from './api'

/**
 * Changes a workspace ("main" or "preset:<id>") from anywhere (image menus, mask editor). The tab
 * showing it reloads it through the "workspace" event.
 */
export async function updateWorkspace(key: string, fn: (ws: Workspace) => Workspace): Promise<void> {
  const ws = await api.workspace(key)
  await api.saveWorkspace(key, fn(ws))
}

const updateMainWorkspace = (fn: (ws: Workspace) => Workspace): Promise<void> => updateWorkspace('main', fn)

/** I2I: makes an image the source of a workspace (Main by default). */
export async function useAsI2I(input: { imageId?: number; path?: string }, key = 'main'): Promise<void> {
  const src = await api.sourceFromImage(input)
  await updateWorkspace(key, (w) => ({ ...w, source: { path: src.path, strength: w.source?.strength ?? 0.7, noise: w.source?.noise ?? 0 } }))
}

/** Adds an image to the reference library and switches it on for the Main prompt. */
export async function addAsReference(input: { imageId?: number; path?: string }): Promise<string> {
  const ref = await api.refFromImage(input)
  await updateMainWorkspace((w) => ({ ...w, referenceIds: [...w.referenceIds.filter((x) => x !== ref.id), ref.id] }))
  return ref.name
}

/** Adds an image to the vibe library and switches it on for the Main prompt. */
export async function addAsVibe(input: { imageId?: number; path?: string }): Promise<string> {
  const v = await api.vibeFromImage(input)
  await updateMainWorkspace((w) => ({ ...w, vibeIds: [...w.vibeIds.filter((x) => x !== v.id), v.id].slice(-16) }))
  return v.name
}
