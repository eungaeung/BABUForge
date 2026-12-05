import sharp from 'sharp'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import JSZip from 'jszip'
import type { Core } from './core'
import { EXT, encodeImage, formatOf, imageSize, readImageText, type OutputFormat } from './image-io'
import { writeUnique } from './storage'
import { BackgroundRemover } from './rembg'
import { parseNaiMetadata } from '@shared/nai/metadata'
import { DEFAULT_EDITOR_OPTIONS, EXTRA_MODEL_BASE, EXTRA_MODEL_SOURCE, UPSCALE_MODELS, type EditorJob, type EditorOptions, type EditorStatus, type UpscaleModel } from '@shared/editor'

/**
 * Editor mode: batch post-processing of image files.
 * - upscale: Real-ESRGAN ncnn-vulkan (BSD-3-Clause) as a separate process, then re-encoded
 * - rembg: background removal on this PC (see rembg.ts), saved with transparency
 * - convert: re-encode only (format, quality, metadata)
 * Inputs are file paths, so files outside the app's library work too. When a source is an image
 * the app knows, the result is added to the library next to it (same scene).
 */

export const ENGINE_URL = 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip'
export const ENGINE_SHA256 = 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d'
const KEEP = /^(realesrgan-ncnn-vulkan\.exe|vcomp140\.dll|models\/realesr-animevideov3-x[234]\.(bin|param)|models\/realesrgan-x4plus(-anime)?\.(bin|param))$/
const IMAGE_EXT = new Set(['.png', '.webp', '.jpg', '.jpeg'])

export function sanitizeEditorOptions(input: unknown): EditorOptions {
  const o = { ...DEFAULT_EDITOR_OPTIONS, ...(input && typeof input === 'object' ? input : {}) } as EditorOptions
  const model = UPSCALE_MODELS.find((m) => m.id === o.model) ?? UPSCALE_MODELS[0]!
  return {
    tool: o.tool === 'convert' || o.tool === 'rembg' ? o.tool : 'upscale',
    model: model.id,
    scale: model.scales.includes(Number(o.scale)) ? Number(o.scale) : model.scales[model.scales.length - 1]!,
    tta: o.tta === true,
    gpu: Number.isInteger(o.gpu) ? Math.max(-1, Math.min(16, o.gpu)) : -1,
    tile: Number.isInteger(o.tile) ? (o.tile > 0 ? Math.max(32, Math.min(1024, o.tile)) : 0) : 0,
    format: ['original', 'png', 'webp', 'jpeg'].includes(o.format) ? o.format : 'original',
    quality: Math.max(1, Math.min(100, Math.round(Number(o.quality) || 90))),
    keepMeta: o.keepMeta !== false,
    outputMode: o.outputMode === 'folder' ? 'folder' : 'beside',
    outputDir: typeof o.outputDir === 'string' ? o.outputDir : '',
    suffix: typeof o.suffix === 'string' ? o.suffix.replace(/[<>:"/\\|?*]/g, '') : ''
  }
}

/** Image files in a folder (not its subfolders unless asked). */
export function imagesInFolder(dir: string, recursive = false): string[] {
  const out: string[] = []
  const walk = (d: string, depth: number): void => {
    let names: string[] = []
    try {
      names = readdirSync(d)
    } catch {
      return
    }
    for (const n of names.sort()) {
      const p = join(d, n)
      let st
      try {
        st = statSync(p)
      } catch {
        continue
      }
      if (st.isDirectory()) {
        if (recursive && depth < 12) walk(p, depth + 1)
      } else if (IMAGE_EXT.has(extname(n).toLowerCase())) out.push(p)
    }
  }
  walk(dir, 0)
  return out
}

/** Side of the square the model preview upscales, in source pixels. */
const PREVIEW_SIDE = 96

export class Editor {
  private readonly jobs: (EditorJob & { opts: EditorOptions })[] = []
  private running = false
  private proc: ChildProcess | null = null
  private nextId = 1
  private installing: Promise<void> | null = null
  private installProgress: number | null = null
  private installError: string | null = null
  private gpus: { id: number; name: string }[] | null = null
  private modelDownload: EditorStatus['modelDownload'] = null
  readonly rembg: BackgroundRemover

  constructor(
    private readonly core: Core,
    private readonly dir: string,
    rembgDir: string
  ) {
    this.rembg = new BackgroundRemover(rembgDir, () => this.emit())
  }

  private get exe(): string {
    return join(this.dir, 'realesrgan-ncnn-vulkan.exe')
  }

  private installed(): boolean {
    return existsSync(this.exe) && existsSync(join(this.dir, 'models'))
  }

  status(): EditorStatus {
    return {
      engine: {
        installed: this.installed(),
        installing: this.installing !== null,
        installProgress: this.installProgress,
        installError: this.installError,
        platformOk: process.platform === 'win32'
      },
      rembg: this.rembg.status(),
      models: UPSCALE_MODELS.filter((m) => m.extra && this.hasModel(m.id)).map((m) => m.id),
      modelDownload: this.modelDownload,
      gpus: this.gpus,
      jobs: this.jobs.map(({ opts: _o, ...j }) => ({ ...j }))
    }
  }

  private emit(): void {
    this.core.events.emit({ type: 'editor', status: this.status() })
  }

  /** Downloads and unpacks the engine; a second call waits for the first. */
  install(): Promise<void> {
    if (this.installing) return this.installing
    this.installError = null
    this.installProgress = 0
    this.installing = (async () => {
      try {
        const res = await fetch(ENGINE_URL)
        if (!res.ok || !res.body) throw new Error(`내려받기 실패 (${res.status})`)
        const total = Number(res.headers.get('content-length')) || 45_474_481
        const chunks: Uint8Array[] = []
        let got = 0
        let lastEmit = 0
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          got += value.length
          this.installProgress = Math.min(99, Math.round((got / total) * 100))
          if (Date.now() - lastEmit > 300) {
            lastEmit = Date.now()
            this.emit()
          }
        }
        const zipData = Buffer.concat(chunks)
        if (createHash('sha256').update(zipData).digest('hex') !== ENGINE_SHA256) {
          throw new Error('내려받은 파일의 해시가 맞지 않습니다. 파일이 바뀌었거나 손상되었습니다.')
        }
        const zip = await JSZip.loadAsync(zipData)
        mkdirSync(join(this.dir, 'models'), { recursive: true })
        for (const [name, entry] of Object.entries(zip.files)) {
          if (entry.dir || !KEEP.test(name)) continue
          writeFileSync(join(this.dir, name), await entry.async('nodebuffer'))
        }
        writeFileSync(join(this.dir, 'NOTICE.txt'), `Real-ESRGAN ncnn-vulkan (BSD-3-Clause)\nhttps://github.com/xinntao/Real-ESRGAN\nSource: ${ENGINE_URL}\nSHA-256: ${ENGINE_SHA256}\n`)
        if (!existsSync(this.exe)) throw new Error('압축 파일에 실행 파일이 없습니다')
      } catch (err) {
        this.installError = (err as Error).message
        rmSync(this.exe, { force: true })
        throw err
      } finally {
        this.installing = null
        this.installProgress = null
        this.emit()
      }
    })()
    this.emit()
    return this.installing
  }

  private hasModel(id: UpscaleModel): boolean {
    return existsSync(join(this.dir, 'models', `${id}.param`)) && existsSync(join(this.dir, 'models', `${id}.bin`))
  }

  /** Downloads one extra model (param + bin) into the engine's model folder. */
  async installModel(id: UpscaleModel): Promise<void> {
    const model = UPSCALE_MODELS.find((m) => m.id === id)
    if (!model?.extra) throw new Error('받을 수 있는 모델이 아닙니다')
    if (!this.installed()) throw new Error('업스케일 엔진을 먼저 받으세요')
    if (this.modelDownload && !this.modelDownload.error) throw new Error('다른 모델을 받는 중입니다')
    this.modelDownload = { id, progress: 0 }
    this.emit()
    const dir = join(this.dir, 'models')
    try {
      const files: [string, Buffer][] = []
      for (const ext of ['param', 'bin']) {
        const res = await fetch(`${EXTRA_MODEL_BASE}/${id}.${ext}`)
        if (!res.ok || !res.body) throw new Error(`내려받기 실패 (${res.status})`)
        const total = Number(res.headers.get('content-length')) || model.extra.mb * 1024 * 1024
        const chunks: Uint8Array[] = []
        let got = 0
        let lastEmit = 0
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          chunks.push(value)
          got += value.length
          if (ext === 'bin' && Date.now() - lastEmit > 300) {
            lastEmit = Date.now()
            this.modelDownload = { id, progress: Math.min(99, Math.round((got / total) * 100)) }
            this.emit()
          }
        }
        const data = Buffer.concat(chunks)
        // A ncnn param file starts with its magic number; anything else is an error page.
        if (ext === 'param' && !data.subarray(0, 16).toString().trim().startsWith('7767517')) throw new Error('모델 파일 형식이 아닙니다')
        files.push([join(dir, `${id}.${ext}`), data])
      }
      mkdirSync(dir, { recursive: true })
      for (const [path, data] of files) writeFileSync(path, data)
      writeFileSync(join(dir, `${id}.NOTICE.txt`), `${model.label}\nSource: ${EXTRA_MODEL_SOURCE}\nLicense: ${model.extra.license}\n`)
      this.modelDownload = null
    } catch (err) {
      this.modelDownload = { id, progress: 0, error: (err as Error).message }
      throw err
    } finally {
      this.emit()
    }
  }

  /** Asks the engine which Vulkan GPUs it sees (it prints them before failing on a missing input). */
  async probeGpus(): Promise<{ id: number; name: string }[]> {
    if (!this.installed()) return []
    const text = await new Promise<string>((resolve) => {
      let out = ''
      const p = spawn(this.exe, ['-i', join(this.dir, '__none__.png'), '-o', join(this.dir, '__none_out__.png')], { cwd: this.dir, windowsHide: true })
      p.stdout.on('data', (d: Buffer) => (out += d.toString()))
      p.stderr.on('data', (d: Buffer) => (out += d.toString()))
      p.on('close', () => resolve(out))
      p.on('error', () => resolve(out))
      setTimeout(() => p.kill(), 15_000)
    })
    const found = new Map<number, string>()
    for (const m of text.matchAll(/^\[(\d+) ([^\]]+)\]/gm)) found.set(Number(m[1]), m[2]!.trim())
    this.gpus = [...found.entries()].map(([id, name]) => ({ id, name }))
    this.emit()
    return this.gpus
  }

  enqueue(paths: string[], options: unknown): EditorJob[] {
    const opts = sanitizeEditorOptions(options)
    if (opts.tool === 'upscale' && !this.installed()) throw new Error('업스케일 엔진을 먼저 받으세요')
    if (opts.tool === 'upscale' && !this.hasModel(opts.model)) throw new Error('고른 업스케일 모델을 먼저 받으세요')
    if (opts.tool === 'rembg' && !this.rembg.installed()) throw new Error('배경 제거 모델을 먼저 받으세요')
    if (opts.outputMode === 'folder' && !opts.outputDir.trim()) throw new Error('출력 폴더를 고르세요')
    const added: EditorJob[] = []
    for (const path of [...new Set(paths)]) {
      if (!existsSync(path) || !IMAGE_EXT.has(extname(path).toLowerCase())) continue
      const job = { id: this.nextId++, tool: opts.tool, name: basename(path), path, status: 'pending' as const, progress: 0, opts }
      this.jobs.push(job)
      added.push({ ...job })
    }
    if (!added.length) throw new Error('처리할 이미지 파일이 없습니다 (PNG, WebP, JPEG)')
    this.emit()
    void this.pump()
    return added
  }

  cancel(jobId?: number): void {
    for (const j of this.jobs) {
      if (jobId !== undefined && j.id !== jobId) continue
      if (j.status === 'pending') j.status = 'cancelled'
      if (j.status === 'running') {
        j.status = 'cancelled'
        this.proc?.kill()
      }
    }
    this.emit()
  }

  clearFinished(): void {
    for (let i = this.jobs.length - 1; i >= 0; i--) if (!['pending', 'running'].includes(this.jobs[i]!.status)) this.jobs.splice(i, 1)
    this.emit()
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      for (let job = this.jobs.find((j) => j.status === 'pending'); job; job = this.jobs.find((j) => j.status === 'pending')) {
        job.status = 'running'
        this.emit()
        try {
          await this.runOne(job)
          if ((job.status as EditorJob['status']) === 'running') job.status = 'done'
        } catch (err) {
          if ((job.status as EditorJob['status']) !== 'cancelled') {
            job.status = 'failed'
            job.error = (err as Error).message
          }
        }
        this.emit()
      }
    } finally {
      this.running = false
      this.proc = null
    }
  }

  private upscaleToPng(job: EditorJob & { opts: EditorOptions }, out: string): Promise<void> {
    const o = job.opts
    const args = ['-i', job.path, '-o', out, '-n', o.model, '-s', String(o.scale), '-t', String(o.tile), '-f', 'png']
    if (o.gpu >= 0) args.push('-g', String(o.gpu))
    if (o.tta) args.push('-x')
    return new Promise<void>((resolve, reject) => {
      const p = spawn(this.exe, args, { cwd: this.dir, windowsHide: true })
      this.proc = p
      let errText = ''
      const onData = (d: Buffer): void => {
        const text = d.toString()
        errText = (errText + text).slice(-4000)
        const m = [...text.matchAll(/(\d+(?:\.\d+)?)%/g)].pop()
        if (m) {
          job.progress = Math.min(95, Number(m[1]) * 0.95)
          this.emit()
        }
      }
      p.stdout.on('data', onData)
      p.stderr.on('data', onData)
      p.on('error', (e) => reject(new Error(`업스케일 엔진을 실행하지 못했습니다: ${e.message}`)))
      p.on('close', (code) => {
        this.proc = null
        if (job.status === 'cancelled') return reject(new Error('cancelled'))
        if (code === 0 && existsSync(out)) return resolve()
        reject(new Error(explain(errText, code)))
      })
    })
  }

  /**
   * Model preview: a small square from the middle of `path`, upscaled with the chosen model.
   * Returns the square as it is and the result, both PNG data URLs.
   */
  async preview(path: string, o: Pick<EditorOptions, 'model' | 'scale' | 'gpu'>): Promise<{ before: string; after: string }> {
    if (!this.installed()) throw new Error('업스케일 엔진을 먼저 받으세요')
    const model = UPSCALE_MODELS.find((m) => m.id === o.model)
    if (!model) throw new Error('알 수 없는 모델입니다')
    if (model.extra && !this.hasModel(model.id)) throw new Error(`${model.label} 모델을 먼저 받으세요`)
    if (!existsSync(path)) throw new Error('이미지를 찾을 수 없습니다')
    const scale = model.scales.includes(o.scale) ? o.scale : model.scales[model.scales.length - 1]!
    const meta = await sharp(readFileSync(path)).metadata()
    const W = meta.width ?? 1
    const H = meta.height ?? 1
    const side = Math.min(PREVIEW_SIDE, W, H)
    const crop = await sharp(readFileSync(path))
      .extract({ left: Math.floor((W - side) / 2), top: Math.floor((H - side) / 2), width: side, height: side })
      .png()
      .toBuffer()
    const tmpDir = join(this.core.dataDir, 'tmp')
    mkdirSync(tmpDir, { recursive: true })
    const stem = join(tmpDir, `preview_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    const input = `${stem}_in.png`
    const out = `${stem}_out.png`
    writeFileSync(input, crop)
    try {
      const args = ['-i', input, '-o', out, '-n', model.id, '-s', String(scale), '-f', 'png']
      if (o.gpu >= 0) args.push('-g', String(o.gpu))
      await new Promise<void>((resolve, reject) => {
        const p = spawn(this.exe, args, { cwd: this.dir, windowsHide: true })
        let errText = ''
        const onData = (d: Buffer): void => {
          errText = (errText + d.toString()).slice(-4000)
        }
        p.stdout.on('data', onData)
        p.stderr.on('data', onData)
        p.on('error', (e) => reject(new Error(`업스케일 엔진을 실행하지 못했습니다: ${e.message}`)))
        p.on('close', (code) => (code === 0 && existsSync(out) ? resolve() : reject(new Error(explain(errText, code)))))
      })
      const url = (b: Buffer): string => `data:image/png;base64,${b.toString('base64')}`
      return { before: url(crop), after: url(readFileSync(out)) }
    } finally {
      rmSync(input, { force: true })
      rmSync(out, { force: true })
    }
  }

  private async runOne(job: EditorJob & { opts: EditorOptions }): Promise<void> {
    const o = job.opts
    const src = readFileSync(job.path)
    const meta = await readImageText(src)
    let pixels: Buffer = src
    if (job.tool === 'upscale') {
      const tmpDir = join(this.core.dataDir, 'tmp')
      mkdirSync(tmpDir, { recursive: true })
      const tmp = join(tmpDir, `edit_${job.id}.png`)
      try {
        await this.upscaleToPng(job, tmp)
        pixels = readFileSync(tmp)
      } finally {
        rmSync(tmp, { force: true })
      }
    }
    if (job.tool === 'rembg') {
      job.progress = 10
      this.emit()
      pixels = await this.rembg.cut(src)
      if ((job.status as EditorJob['status']) === 'cancelled') throw new Error('cancelled')
    }
    let format: OutputFormat = o.format === 'original' ? (formatOf(job.path) ?? 'png') : o.format
    // JPEG has no transparency: a cut-out goes to PNG instead.
    if (job.tool === 'rembg' && format === 'jpeg') format = 'png'
    const transparentLossless = this.core.settings.get().webpTransparentLossless
    const data = await encodeImage(pixels, { format, quality: o.quality, keepMeta: o.keepMeta, transparentLossless }, meta)

    const dir = o.outputMode === 'folder' ? o.outputDir : dirname(job.path)
    const stem = basename(job.path, extname(job.path)) + o.suffix.replaceAll('{scale}', String(o.scale))
    const path = writeUnique(dir, stem, EXT[format], data)
    job.outputPath = path
    job.progress = 100

    // Results of library images join the library; beside a scene image they join its scene.
    const known = this.core.images.byPath(job.path)
    if (known || o.outputMode === 'beside') {
      const size = await imageSize(data)
      const parsed = parseNaiMetadata(meta)
      const rec = this.core.images.insert({
        path,
        source: job.tool === 'upscale' ? 'upscale' : 'edited',
        createdAt: Date.now(),
        model: known?.model ?? parsed.model ?? null,
        seed: known?.seed ?? parsed.seed ?? null,
        width: size.width,
        height: size.height,
        params: known?.params ?? null,
        sceneId: o.outputMode === 'beside' ? (known?.sceneId ?? null) : null
      })
      this.core.events.emit({ type: 'image', image: rec })
    }
  }
}

function explain(stderr: string, code: number | null): string {
  if (/vkCreateInstance|invalid gpu|vulkan/i.test(stderr)) {
    return 'Vulkan을 쓸 수 있는 GPU를 찾지 못했습니다. 그래픽 드라이버를 최신으로 올리거나 GPU 선택을 바꿔 보세요.'
  }
  if (/out of memory|alloc/i.test(stderr)) return 'GPU 메모리가 부족합니다. 타일 크기를 줄여 보세요 (예: 128).'
  const last = stderr.trim().split('\n').filter((l) => !/^\d+(\.\d+)?%$/.test(l.trim())).pop() ?? ''
  return `업스케일 실패 (코드 ${code ?? '?'})${last ? `: ${last.slice(0, 200)}` : ''}`
}
