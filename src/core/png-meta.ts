import { inflateSync } from 'node:zlib'

/**
 * Reads and writes PNG text chunks (tEXt, zTXt, iTXt). NovelAI stores its generation data there:
 * Title, Description (prompt), Software, Source (model), Comment (JSON with every parameter).
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function isPng(data: Uint8Array): boolean {
  return data.length > 8 && Buffer.from(data.subarray(0, 8)).equals(SIGNATURE)
}

interface Chunk {
  type: string
  data: Buffer
  /** Byte range of the whole chunk (length, type, data, crc). */
  start: number
  end: number
}

function chunks(png: Buffer): Chunk[] {
  const out: Chunk[] = []
  let pos = 8
  while (pos + 12 <= png.length) {
    const len = png.readUInt32BE(pos)
    const type = png.toString('latin1', pos + 4, pos + 8)
    const end = pos + 12 + len
    if (end > png.length) break
    out.push({ type, data: png.subarray(pos + 8, pos + 8 + len), start: pos, end })
    pos = end
    if (type === 'IEND') break
  }
  return out
}

export function readPngText(data: Uint8Array): Record<string, string> {
  const png = Buffer.from(data)
  if (!isPng(png)) return {}
  const out: Record<string, string> = {}
  for (const c of chunks(png)) {
    try {
      if (c.type === 'tEXt') {
        const sep = c.data.indexOf(0)
        if (sep > 0) out[c.data.toString('latin1', 0, sep)] = c.data.toString('latin1', sep + 1)
      } else if (c.type === 'zTXt') {
        const sep = c.data.indexOf(0)
        if (sep > 0) out[c.data.toString('latin1', 0, sep)] = inflateSync(c.data.subarray(sep + 2)).toString('latin1')
      } else if (c.type === 'iTXt') {
        // keyword \0 compressed-flag method lang \0 translated \0 text
        const k = c.data.indexOf(0)
        const compressed = c.data[k + 1] === 1
        const lang = c.data.indexOf(0, k + 3)
        const trans = c.data.indexOf(0, lang + 1)
        const body = c.data.subarray(trans + 1)
        out[c.data.toString('latin1', 0, k)] = (compressed ? inflateSync(body) : body).toString('utf8')
      }
    } catch {
      // Skip a damaged chunk.
    }
  }
  // NovelAI writes UTF-8 bytes into tEXt; decode them as UTF-8 so Korean text survives.
  for (const key of Object.keys(out)) {
    const v = out[key]!
    if (/[\x80-\xff]/.test(v)) out[key] = Buffer.from(v, 'latin1').toString('utf8')
  }
  return out
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function textChunk(key: string, value: string): Buffer {
  // iTXt keeps UTF-8 exact; uncompressed so other tools read it easily.
  const data = Buffer.concat([Buffer.from(key, 'latin1'), Buffer.from([0, 0, 0, 0, 0]), Buffer.from(value, 'utf8')])
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write('iTXt', 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/** Returns a copy of `png` with the given text entries added right before IEND. */
export function writePngText(data: Uint8Array, entries: Record<string, string>): Buffer {
  const png = Buffer.from(data)
  const iend = chunks(png).find((c) => c.type === 'IEND')
  if (!iend) throw new Error('PNG 끝을 찾지 못했습니다')
  const added = Object.entries(entries).map(([k, v]) => textChunk(k, v))
  return Buffer.concat([png.subarray(0, iend.start), ...added, png.subarray(iend.start)])
}
