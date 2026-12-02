import JSZip from 'jszip'
import { BLEND_MODES, DEFAULT_TEXT, type BlendMode, type TextSpec } from '../paint'
import { layerCtx, type Layer } from './model'

/** Layers as a work file (ZIP: manifest + one PNG per layer) to continue later. */
export async function packWork(layers: Layer[], activeId: number, size: { w: number; h: number }): Promise<Blob> {
  const zip = new JSZip()
  for (const [i, l] of layers.entries()) {
    const blob = await new Promise<Blob>((res, rej) => l.canvas.toBlob((b) => (b ? res(b) : rej(new Error('레이어를 저장하지 못했습니다'))), 'image/png'))
    zip.file(`layer-${i}.png`, blob)
  }
  zip.file(
    'manifest.json',
    JSON.stringify({ app: 'BABUForge', kind: 'paint-work', version: 1, width: size.w, height: size.h, active: layers.findIndex((l) => l.id === activeId), layers: layers.map(({ canvas: _c, id: _i, ...l }) => l) })
  )
  return zip.generateAsync({ type: 'blob' })
}

export interface Work {
  width: number
  height: number
  layers: Layer[]
  /** The layer that was active. */
  active: Layer
}

/** Reads a work file; `create` makes the empty layers. */
export async function unpackWork(data: Blob, create: (name: string, w: number, h: number) => Layer): Promise<Work> {
  const zip = await JSZip.loadAsync(data)
  const manifest = JSON.parse((await zip.file('manifest.json')?.async('string')) ?? 'null') as {
    kind?: string
    width: number
    height: number
    active: number
    layers: { name: string; visible: boolean; opacity: number; blend?: BlendMode; text?: Partial<TextSpec> }[]
  } | null
  if (!manifest || manifest.kind !== 'paint-work') throw new Error('BABUForge 그림 작업 파일이 아닙니다')
  const { width, height } = manifest
  const layers: Layer[] = []
  for (const [i, info] of manifest.layers.entries()) {
    const png = await zip.file(`layer-${i}.png`)?.async('blob')
    if (!png) continue
    const bmp = await createImageBitmap(png)
    const l = create(info.name, width, height)
    l.visible = info.visible
    l.opacity = info.opacity
    // Work files from before blend modes and editable text have neither.
    if (BLEND_MODES.some((b) => b.id === info.blend)) l.blend = info.blend!
    const t = info.text
    if (t && typeof t.text === 'string' && typeof t.x === 'number' && typeof t.y === 'number') l.text = { ...DEFAULT_TEXT, ...t, text: t.text, x: t.x, y: t.y }
    layerCtx(l).drawImage(bmp, 0, 0)
    layers.push(l)
  }
  if (!layers.length) throw new Error('작업 파일에 레이어가 없습니다')
  return { width, height, layers, active: layers[manifest.active] ?? layers[0]! }
}
