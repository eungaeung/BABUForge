import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { InferenceSession } from 'onnxruntime-node'
import type { RembgStatus } from '@shared/editor'

/**
 * Background removal on this PC: the anime segmentation model ISNet-IS by SkyTNT (Apache-2.0),
 * run with ONNX Runtime (MIT). The model (176 MB) is fetched once, on request, from a fixed
 * revision and checked against its hash. The GPU is used through DirectML when it works; the CPU
 * otherwise.
 */

const REVISION = '493cb60893f47441b26ec4fb9a306bce9e342982'
export const REMBG_MODEL_URL = `https://huggingface.co/skytnt/anime-seg/resolve/${REVISION}/isnetis.onnx`
export const REMBG_MODEL_SHA256 = 'f15622d853e8260172812b657053460e20806f04b9e05147d49af7bed31a6e99'
const MODEL_BYTES = 176_069_933
/** The model works on a square of this side; the picture is fitted in with black bars. */
const SIDE = 1024

export class BackgroundRemover {
  private installing: Promise<void> | null = null
  private progress: number | null = null
  private error: string | null = null
  private session: Promise<{ session: InferenceSession; device: 'gpu' | 'cpu' }> | null = null
  private device: 'gpu' | 'cpu' | null = null

  constructor(
    private readonly dir: string,
    private readonly onChange: () => void
  ) {}

  private get modelPath(): string {
    return join(this.dir, 'isnetis.onnx')
  }

  installed(): boolean {
    return existsSync(this.modelPath)
  }

  status(): RembgStatus {
    return { installed: this.installed(), installing: this.installing !== null, progress: this.progress, error: this.error, device: this.device }
  }

  /** Downloads the model; a second call waits for the first. */
  install(): Promise<void> {
    if (this.installing) return this.installing
    this.error = null
    this.progress = 0
    this.installing = (async () => {
      const part = `${this.modelPath}.part`
      try {
        mkdirSync(this.dir, { recursive: true })
        const res = await fetch(REMBG_MODEL_URL)
        if (!res.ok || !res.body) throw new Error(`내려받기 실패 (${res.status})`)
        const total = Number(res.headers.get('content-length')) || MODEL_BYTES
        const hash = createHash('sha256')
        const out = createWriteStream(part)
        let got = 0
        let lastEmit = 0
        const reader = res.body.getReader()
        try {
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            hash.update(value)
            if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()))
            got += value.length
            this.progress = Math.min(99, Math.round((got / total) * 100))
            if (Date.now() - lastEmit > 300) {
              lastEmit = Date.now()
              this.onChange()
            }
          }
        } finally {
          await new Promise<void>((r) => out.end(r))
        }
        if (hash.digest('hex') !== REMBG_MODEL_SHA256) throw new Error('내려받은 모델의 해시가 맞지 않습니다. 파일이 바뀌었거나 손상되었습니다.')
        renameSync(part, this.modelPath)
        writeFileSync(
          join(this.dir, 'NOTICE.txt'),
          `ISNet-IS anime segmentation model by SkyTNT (Apache-2.0)\nhttps://github.com/SkyTNT/anime-segmentation\nSource: ${REMBG_MODEL_URL}\nSHA-256: ${REMBG_MODEL_SHA256}\n`
        )
      } catch (err) {
        this.error = (err as Error).message
        rmSync(part, { force: true })
        throw err
      } finally {
        this.installing = null
        this.progress = null
        this.onChange()
      }
    })()
    this.onChange()
    return this.installing
  }

  /** The model, loaded once. DirectML first; the CPU when the GPU cannot take it. */
  private load(): Promise<{ session: InferenceSession; device: 'gpu' | 'cpu' }> {
    if (!this.session) {
      this.session = (async () => {
        const ort = await import('onnxruntime-node')
        try {
          const session = await ort.InferenceSession.create(this.modelPath, { executionProviders: ['dml'] })
          return { session, device: 'gpu' as const }
        } catch {
          const session = await ort.InferenceSession.create(this.modelPath, { executionProviders: ['cpu'] })
          return { session, device: 'cpu' as const }
        }
      })()
      this.session.then(
        (s) => {
          this.device = s.device
          this.onChange()
        },
        () => (this.session = null)
      )
    }
    return this.session
  }

  /** How sure the model is, per pixel (0–255), at the picture's own size. */
  async mask(input: Buffer): Promise<{ mask: Buffer; width: number; height: number }> {
    if (!this.installed()) throw new Error('배경 제거 모델을 먼저 받으세요')
    const meta = await sharp(input).metadata()
    const w0 = meta.width ?? 0
    const h0 = meta.height ?? 0
    if (!w0 || !h0) throw new Error('이미지 크기를 읽지 못했습니다')
    const [w, h] = h0 > w0 ? [Math.max(1, Math.round((SIDE * w0) / h0)), SIDE] : [SIDE, Math.max(1, Math.round((SIDE * h0) / w0))]
    const px = Math.floor((SIDE - w) / 2)
    const py = Math.floor((SIDE - h) / 2)
    // Clear parts of the source count as white, the way they look in most viewers.
    const rgb = await sharp(input).flatten({ background: '#ffffff' }).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const plane = SIDE * SIDE
    const data = new Float32Array(3 * plane)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 3
        const d = (y + py) * SIDE + (x + px)
        data[d] = rgb[s]! / 255
        data[plane + d] = rgb[s + 1]! / 255
        data[2 * plane + d] = rgb[s + 2]! / 255
      }
    }
    const ort = await import('onnxruntime-node')
    const { session } = await this.load()
    const result = await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', data, [1, 3, SIDE, SIDE]) })
    const pred = result[session.outputNames[0]!]!.data as Float32Array
    const small = Buffer.alloc(w * h)
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) small[y * w + x] = Math.round(Math.max(0, Math.min(1, pred[(y + py) * SIDE + (x + px)]!)) * 255)
    }
    const mask = await sharp(small, { raw: { width: w, height: h, channels: 1 } }).resize(w0, h0, { fit: 'fill' }).extractChannel(0).raw().toBuffer()
    return { mask, width: w0, height: h0 }
  }

  /**
   * The picture with its background made clear, as a PNG. A source that is already partly clear
   * stays clear there. Fully clear pixels carry no colour, so nothing of the old background hides
   * under them.
   */
  async cut(input: Buffer): Promise<Buffer> {
    const { mask, width, height } = await this.mask(input)
    const rgba = await sharp(input).ensureAlpha().raw().toBuffer()
    for (let i = 0; i < width * height; i++) {
      const a = Math.min(rgba[i * 4 + 3]!, mask[i]!)
      rgba[i * 4 + 3] = a <= 1 ? 0 : a >= 254 ? 255 : a
      if (a <= 1) rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = 0
    }
    return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer()
  }
}
