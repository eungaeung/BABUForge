import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import type { Core, Desktop } from './core'
import { encodeImage, formatOf, toPng } from './image-io'

/** Copies a picture file to the clipboard, whatever its format. */
export async function copyImageFile(desktop: Desktop, path: string): Promise<void> {
  await desktop.copyImage(await toPng(await readFile(path)))
}

/** "다른 이름으로 저장": the file as it is, or without metadata when exports drop it. */
export async function saveImageFileAs(core: Core, desktop: Desktop, path: string): Promise<boolean> {
  if (core.settings.get().exportKeepMeta) return desktop.saveImageAs(path)
  const format = formatOf(path) ?? 'png'
  const data = await encodeImage(await readFile(path), { format, quality: 95, keepMeta: false })
  return desktop.saveBytes(basename(path), data, { name: format.toUpperCase(), extensions: [format === 'jpeg' ? 'jpg' : format] })
}
