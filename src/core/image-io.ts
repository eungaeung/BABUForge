import sharp from 'sharp'
import exifReader from 'exif-reader'
import { isPng, readPngText, writePngText } from './png-meta'
import { hasStealthData, wipeStealthData } from '@shared/stealth-meta'
import { hasTransparency } from './detail-inpaint'

// libvips keeps recently read files open by default. On Windows an open file cannot be deleted
// or moved, so a thumbnail could block the trash or a picture swap. Keep no files open.
sharp.cache({ files: 0 })

/**
 * Image encoding with the generation data carried along.
 * - PNG keeps NovelAI's text chunks (Title, Description, Comment…).
 * - WebP / JPEG keep the same entries as JSON in EXIF UserComment, the place NovelAI's own WebP
 *   files use. Non-ASCII text is \u-escaped so the comment stays plain ASCII.
 */

export type OutputFormat = 'png' | 'webp' | 'jpeg'

export interface EncodeOptions {
  format: OutputFormat
  /** 1–100, WebP / JPEG only. 100 with WebP means lossless. */
  quality: number
  /** Embed the text entries (prompt, seed…) in the output. */
  keepMeta: boolean
  /** WebP: a picture with a transparent background is saved lossless whatever the quality. */
  transparentLossless?: boolean
}

export function formatOf(path: string): OutputFormat | null {
  const ext = path.toLowerCase().split('.').pop()
  return ext === 'png' ? 'png' : ext === 'webp' ? 'webp' : ext === 'jpg' || ext === 'jpeg' ? 'jpeg' : null
}

export const EXT: Record<OutputFormat, string> = { png: '.png', webp: '.webp', jpeg: '.jpg' }

const asciiJson = (v: unknown): string => JSON.stringify(v).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** Text entries of any supported image: PNG chunks, or the EXIF UserComment of WebP / JPEG. */
export async function readImageText(data: Buffer): Promise<Record<string, string>> {
  if (isPng(data)) return readPngText(data)
  try {
    const { exif } = await sharp(data).metadata()
    if (!exif) return {}
    const tags = exifReader(exif) as { Photo?: { UserComment?: Buffer | string }; Image?: { ImageDescription?: string } }
    let comment = tags.Photo?.UserComment
    if (Buffer.isBuffer(comment)) {
      // 8-byte character code ("ASCII\0\0\0", "UNICODE\0") then the text.
      const code = comment.subarray(0, 8).toString('latin1')
      comment = code.startsWith('UNICODE') ? comment.subarray(8).swap16().toString('utf16le') : comment.subarray(8).toString('utf8')
    }
    const text = (comment ?? tags.Image?.ImageDescription ?? '').replace(/\0+$/, '').trim()
    if (!text) return {}
    try {
      const parsed = JSON.parse(text) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const o = parsed as Record<string, unknown>
        // Our own files: a map of entries. NovelAI WebP: the Comment JSON itself.
        if (typeof o.Comment === 'string' || typeof o.Description === 'string') {
          return Object.fromEntries(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === 'string'))
        }
        return { Comment: text }
      }
    } catch {
      // Plain text comment.
    }
    return { Comment: text }
  } catch {
    return {}
  }
}

/**
 * Re-encodes an image. `meta` replaces whatever text the input carried; when `keepMeta` is false
 * the output has none, and data hidden in the alpha channel is wiped too.
 */
export async function encodeImage(source: Buffer, opts: EncodeOptions, meta: Record<string, string> = {}): Promise<Buffer> {
  const input = opts.keepMeta ? source : await withoutStealth(source)
  const hasMeta = opts.keepMeta && Object.keys(meta).length > 0
  const q = Math.max(1, Math.min(100, Math.round(opts.quality)))
  if (opts.format === 'png') {
    // Re-encoding through sharp drops every old chunk, then the kept entries are added back.
    const out = await sharp(input).png({ compressionLevel: 9 }).toBuffer()
    return hasMeta ? writePngText(out, meta) : out
  }
  let img = sharp(input)
  const lossless = q >= 100 || (opts.format === 'webp' && opts.transparentLossless === true && (await hasTransparency(input)))
  img = opts.format === 'webp' ? img.webp(lossless ? { lossless: true } : { quality: q }) : img.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true })
  if (hasMeta) img = img.withExif({ IFD2: { UserComment: asciiJson(meta) } })
  return img.toBuffer()
}

/** The picture as a PNG; a PNG stays as it is. Goes by the content, not by the file name. */
export async function toPng(data: Buffer): Promise<Buffer> {
  return isPng(data) ? data : sharp(data).png().toBuffer()
}

/** The image without data hidden in its alpha channel; unchanged when there is none. */
async function withoutStealth(input: Buffer): Promise<Buffer> {
  if (!(await sharp(input).metadata()).hasAlpha) return input
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 4 || !hasStealthData(data, info.width, info.height)) return input
  wipeStealthData(data)
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer()
}

export async function imageSize(data: Buffer): Promise<{ width: number; height: number }> {
  try {
    const m = await sharp(data).metadata()
    return { width: m.width ?? 0, height: m.height ?? 0 }
  } catch {
    // A PNG sharp cannot decode (truncated, odd chunks) still states its size in the header.
    if (isPng(data) && data.length >= 24 && data.readUInt32BE(12) === 0x49484452) {
      return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) }
    }
    return { width: 0, height: 0 }
  }
}

/**
 * Small WebP for grids, made on sharp's worker threads so the app never stalls on big images.
 * At least `width` wide and, when given, at least `height` tall (a cropped "cover" display stays
 * sharp); never larger than the original. Keeps transparency. Null if the file cannot be read.
 */
export async function makeThumbnail(path: string, width: number, height = 0): Promise<Buffer | null> {
  try {
    return await sharp(path, { failOn: 'none' })
      .rotate()
      .resize(height ? { width, height, fit: 'outside', withoutEnlargement: true } : { width, withoutEnlargement: true })
      .webp({ quality: 82, effort: 2 })
      .toBuffer()
  } catch {
    return null
  }
}
