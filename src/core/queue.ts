import { basename, join } from 'node:path'
import { buildPayload, type NaiPayload, type PreparedRef, type PreparedSource, type PreparedVibe } from '@shared/nai/payload'
import { MAX_VIBES, vibesAllowed, type VibeSend } from '@shared/vibes'
import { inpaintingModel, refsAllowed, typeForModel } from '@shared/references'
import { prepareMask, prepareRefImage, prepareSourceImage } from './refs'
import { existsSync, readFileSync } from 'node:fs'
import { estimateCost, FREE_MISS_TEXT, type Subscription } from '@shared/nai/cost'
import { MAX_SEED, randomSeed, type GenerationParams } from '@shared/nai/params'
import type { ImageRecord, ImageSource, QueueJob } from '@shared/api'
import { generateAuto, NaiHttpError } from './nai/client'
import { datedName, writeUnique } from './storage'
import { encodeImage, imageSize } from './image-io'
import { requestHash } from './request-hash'
import { composeDetail, composeInpaint, cropRegion, hasTransparency } from './detail-inpaint'
import { isV5 } from '@shared/nai/models'
import { readPngText, writePngText } from './png-meta'
import type { ImagesRepo } from './images-repo'
import type { SettingsRepo } from './settings-repo'
import type { EventBus } from './events'

export interface EnqueueOptions {
  source?: ImageSource
  label?: string
  sceneId?: number
  make?: () => GenerationParams
  /** Called after each image is saved. */
  onImage?: (rec: ImageRecord) => void
  /** Jobs with the same key take turns: one image each, round and round. */
  turns?: string
}

export interface QueueDeps {
  images: ImagesRepo
  settings: SettingsRepo
  events: EventBus
  /** Returns the token or throws with a message for the user. */
  token(): string
  /** Fresh subscription, or null if it could not be read. */
  subscription(): Promise<Subscription | null>
  /** Where a job's images go. Scene jobs pass their scene. */
  saveDir(source: ImageSource, sceneId?: number): string
  /** File name for a scene's images (the scene name). */
  sceneFileStem?: (sceneId: number) => string
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  now?: () => number
  generate?: typeof generateAuto
  /** Moves to another account when the V5 gauge ran out; true if it did. */
  switchAccount?: () => Promise<boolean>
  /** 교대 생성: each image on the next account. */
  rotation?: {
    /** On, with at least two accounts to take turns. */
    on(): boolean
    active(): string
    /** Accounts to try for the next image, in turn order. */
    candidates(): string[]
    activate(id: string): void
    /** An image was made on the account in use. */
    used(): void
  }
  /** Runs a NovelAI request while no other one is running. */
  exclusive?: <T>(fn: () => Promise<T>) => Promise<T>
  /** Vibe encodings: the cached one, or a fresh one from NovelAI (2 Anlas). */
  vibes?: {
    cached(v: VibeSend, model: string): string | null
    encode(v: VibeSend, model: string): Promise<string>
  }
}

/** Large base64 fields (images, vibe encodings) are not kept in the stored request. */
export function compactPayload(payload: NaiPayload): string {
  return JSON.stringify(payload, (_k, v: unknown) => (typeof v === 'string' && v.length > 2000 ? `[${v.length} chars]` : v))
}

/** Vibes this job sends (V4.5 only, at most 16). */
function vibesOf(params: GenerationParams): VibeSend[] {
  return vibesAllowed(params.model) ? (params.vibes ?? []).slice(0, MAX_VIBES) : []
}

const MAX_RETRIES = 5

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve()
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(t)
      resolve()
    })
  })
}

function sniffMime(data: Uint8Array): string {
  return data[0] === 0x89 && data[1] === 0x50 ? 'image/png' : data[0] === 0xff && data[1] === 0xd8 ? 'image/jpeg' : 'image/webp'
}

let nextJobId = 1

/**
 * Runs one image at a time. Before each image it checks the free-only guard against a fresh
 * subscription, so a V5 gauge that runs out mid-batch stops the batch instead of spending Anlas.
 * Retries only 429 and 5xx answers: those arrive before the server starts work, so a retry
 * cannot charge twice. Network errors are not retried for the same reason in reverse.
 */
export class GenerationQueue {
  private readonly jobs: QueueJob[] = []
  /** Images per job that were not made because the same request had been made before. */
  private readonly skipped = new Map<number, number>()
  /** Turn key per job (see EnqueueOptions.turns). */
  private readonly turns = new Map<number, string>()
  private readonly params = new Map<
    number,
    { base: GenerationParams; make?: () => GenerationParams; onImage?: (rec: ImageRecord) => void }
  >()
  private running = false
  /** Fitted reference / source images per job, so each image of a batch reuses them. */
  private readonly prepared = new Map<number, Map<string, string>>()
  private current: AbortController | null = null
  /** Images generated since the app started (short / long breaks count these). */
  private generated = 0
  /** When the timed break clock last started. */
  private timedFrom = 0
  /** A skippable break is running. */
  private inBreak = false
  /** Injected clock for tests. */
  private readonly now: () => number
  /** How long the last images took (request to saved file), for time estimates. */
  private readonly durations: number[] = []
  private readonly sleep: NonNullable<QueueDeps['sleep']>
  private readonly generate: NonNullable<QueueDeps['generate']>

  constructor(private readonly deps: QueueDeps) {
    this.sleep = deps.sleep ?? defaultSleep
    this.now = deps.now ?? Date.now
    this.generate = deps.generate ?? generateAuto
  }

  list(): QueueJob[] {
    return this.jobs.map((j) => ({ ...j }))
  }

  /**
   * Checks the guard, then queues the job. Throws with a user message.
   * `make` builds each image's final params (fragments are picked per image); without it every
   * image uses `params` as is. The guard only reads model, size and steps from `params`.
   */
  async enqueue(params: GenerationParams, count: number, opts: EnqueueOptions = {}): Promise<QueueJob> {
    this.deps.token()
    const n = Math.max(1, Math.min(999, Math.floor(count)))
    await this.assertAllowed(params, n)
    const job: QueueJob = {
      id: nextJobId++,
      label: opts.label ?? '',
      source: opts.source ?? 'basic',
      ...(opts.sceneId !== undefined ? { sceneId: opts.sceneId } : {}),
      total: n,
      done: 0,
      status: 'pending'
    }
    this.jobs.push(job)
    this.params.set(job.id, {
      base: params,
      ...(opts.make ? { make: opts.make } : {}),
      ...(opts.onImage ? { onImage: opts.onImage } : {})
    })
    if (opts.turns) this.turns.set(job.id, opts.turns)
    this.emit()
    void this.pump()
    return { ...job }
  }

  /** Cancels every job of a scene (used when the scene is deleted). */
  cancelScene(sceneId: number): void {
    for (const j of this.jobs) if (j.sceneId === sceneId) this.cancel(j.id)
  }

  /** The scene already has a waiting or running job. */
  sceneBusy(sceneId: number): boolean {
    return this.jobs.some((j) => j.sceneId === sceneId && (j.status === 'pending' || j.status === 'running'))
  }

  cancel(jobId?: number): void {
    let stopCurrent = false
    for (const job of this.jobs) {
      if (jobId !== undefined && job.id !== jobId) continue
      if (job.status === 'running') stopCurrent = true
      if (job.status === 'pending' || job.status === 'running') job.status = 'cancelled'
    }
    if (stopCurrent) this.current?.abort()
    this.emit()
  }

  /** Moves a waiting job one place earlier (-1) or later (+1) among the waiting jobs. */
  move(jobId: number, dir: -1 | 1): void {
    const waiting = this.jobs.filter((j) => j.status === 'pending')
    const i = waiting.findIndex((j) => j.id === jobId)
    const other = waiting[i + dir]
    if (i < 0 || !other) return
    const a = this.jobs.indexOf(waiting[i]!)
    const b = this.jobs.indexOf(other)
    ;[this.jobs[a], this.jobs[b]] = [this.jobs[b]!, this.jobs[a]!]
    this.emit()
  }

  /** Queues the images a failed or cancelled job did not make, as a new job. */
  async retry(jobId: number): Promise<QueueJob> {
    const job = this.jobs.find((j) => j.id === jobId)
    const spec = this.params.get(jobId)
    if (!job || !spec || (job.status !== 'failed' && job.status !== 'cancelled')) throw new Error('다시 할 수 있는 작업이 아닙니다')
    const left = Math.max(1, job.total - job.done)
    return this.enqueue(spec.base, left, {
      source: job.source,
      label: job.label,
      ...(job.sceneId !== undefined ? { sceneId: job.sceneId } : {}),
      ...(spec.make ? { make: spec.make } : {}),
      ...(spec.onImage ? { onImage: spec.onImage } : {})
    })
  }

  /** Average time per image (generation plus the usual gap), or null before the first image. */
  stats(): { avgImageMs: number | null; avgGapMs: number } {
    const s = this.deps.settings.get()
    const avg = this.durations.length ? this.durations.reduce((a, b) => a + b, 0) / this.durations.length : null
    const gap = this.deps.rotation?.on() ? s.rotateSec * 1000 : (s.delayMinMs + s.delayMaxMs) / 2
    return { avgImageMs: avg === null ? null : Math.round(avg), avgGapMs: Math.round(gap) }
  }

  /** Ends the current break now (not a daily-limit wait). */
  skipBreak(): void {
    if (this.inBreak) this.current?.abort()
  }

  /**
   * Wait before the next image: the random gap, or the longest break that is due (breaks do not
   * add up), varied by the jitter setting. 교대 생성 has a gap and a variation of its own.
   */
  private nextWait(): { ms: number; note?: string } {
    const s = this.deps.settings.get()
    const turns = this.deps.rotation?.on() ?? false
    let ms = turns
      ? s.rotateSec * 1000 * (1 + ((Math.random() * 2 - 1) * s.rotateJitterPct) / 100)
      : s.delayMinMs + Math.random() * (s.delayMaxMs - s.delayMinMs)
    let note: string | undefined
    const take = (candidate: number, label: string): void => {
      if (candidate > ms) {
        ms = candidate
        note = label
      }
    }
    if (s.breakShortOn && this.generated > 0 && this.generated % s.breakShortEvery === 0) take(s.breakShortSec * 1000, '짧은 휴식')
    if (s.breakLongOn && this.generated > 0 && this.generated % s.breakLongEvery === 0) take(s.breakLongMin * 60_000, '긴 휴식')
    if (s.breakTimedOn && this.timedFrom && this.now() - this.timedFrom >= s.breakTimedEveryMin * 60_000) {
      take(s.breakTimedMin * 60_000, '시간 휴식')
      if (note === '시간 휴식') this.timedFrom = 0
    }
    if (s.delayJitterPct > 0 && (!turns || note)) ms *= 1 + ((Math.random() * 2 - 1) * s.delayJitterPct) / 100
    return { ms: Math.max(0, ms), ...(note ? { note } : {}) }
  }

  /** Next local midnight after `t`. */
  private static midnightAfter(t: number): number {
    const d = new Date(t)
    d.setHours(24, 0, 0, 0)
    return d.getTime()
  }

  /** Waits while today's generated images reached the daily limit. Re-checks the setting every 30 s. */
  private async waitDailyLimit(job: QueueJob): Promise<void> {
    for (;;) {
      const s = this.deps.settings.get()
      if (!s.dailyLimitOn || job.status !== 'running') break
      const start = new Date(this.now())
      start.setHours(0, 0, 0, 0)
      const today = this.deps.images.countGeneratedSince(start.getTime())
      if (today < s.dailyLimit) break
      const until = GenerationQueue.midnightAfter(this.now())
      job.note = `하루 최대 ${s.dailyLimit}장에 닿아 자정까지 기다립니다`
      job.waitUntil = until
      job.skippable = false
      this.emit()
      this.current = new AbortController()
      await this.sleep(Math.min(30_000, Math.max(0, until - this.now())), this.current.signal)
    }
    if (job.waitUntil && !job.skippable) {
      delete job.note
      delete job.waitUntil
      delete job.skippable
      this.emit()
    }
  }

  /** Moves the job behind the last waiting job that shares its turn key. False if there is none. */
  private passTurn(job: QueueJob): boolean {
    const key = this.turns.get(job.id)
    if (!key) return false
    let last = -1
    this.jobs.forEach((j, i) => {
      if (j !== job && j.status === 'pending' && this.turns.get(j.id) === key) last = i
    })
    if (last < 0) return false
    job.status = 'pending'
    const behind = this.jobs[last]!
    this.jobs.splice(this.jobs.indexOf(job), 1)
    this.jobs.splice(this.jobs.indexOf(behind) + 1, 0, job)
    this.emit()
    return true
  }

  /**
   * 교대 생성: moves to the next account that may make this job's images. Accounts the guard
   * refuses (e.g. not free on them) are skipped; with none left the account in use stays.
   * True when the guard has already passed for the account now in use.
   */
  private async takeTurn(job: QueueJob): Promise<boolean> {
    const r = this.deps.rotation
    const spec = this.params.get(job.id)
    if (!r?.on() || !spec) return false
    const before = r.active()
    for (const id of r.candidates()) {
      r.activate(id)
      try {
        await this.assertAllowed(spec.base, 1, true)
        return true
      } catch {
        // Not on this account; try the next one.
      }
    }
    if (r.active() !== before) r.activate(before)
    return false
  }

  /** Main-mode jobs go before scene jobs; within a priority, first in first out. */
  private nextJob(): QueueJob | undefined {
    const waiting = this.jobs.filter((j) => j.status === 'pending' || j.status === 'running')
    return waiting.find((j) => j.source === 'basic') ?? waiting[0]
  }

  /** Drops finished jobs from the list. */
  clearFinished(): void {
    for (let i = this.jobs.length - 1; i >= 0; i--) {
      if (!['pending', 'running'].includes(this.jobs[i]!.status)) {
        this.params.delete(this.jobs[i]!.id)
        this.prepared.delete(this.jobs[i]!.id)
        this.turns.delete(this.jobs[i]!.id)
        this.skipped.delete(this.jobs[i]!.id)
        this.jobs.splice(i, 1)
      }
    }
    this.emit()
  }

  private async assertAllowed(params: GenerationParams, count: number, switched = false): Promise<Subscription | null> {
    const refCount = refsAllowed(params.model, !!params.source?.maskPath) ? (params.references ?? []).filter((r) => typeForModel(r.settings.type, params.model)).length : 0
    const vibes = vibesOf(params)
    // NovelAI does not take vibe transfer and character references in one request.
    if (refCount && vibes.length) throw new Error('바이브 트랜스퍼와 레퍼런스는 함께 보낼 수 없습니다. 둘 중 하나를 끄세요.')
    const sub = await this.deps.subscription()
    if (!this.deps.settings.get().freeOnly) return sub
    const est = estimateCost(
      {
        model: params.model,
        width: params.width,
        height: params.height,
        steps: params.steps,
        count,
        refCount,
        vibeCount: vibes.length,
        vibeEncodes: vibes.filter((v) => !this.deps.vibes?.cached(v, params.model)).length,
        ...(params.source ? { strength: params.source.maskPath ? 1 : params.source.strength } : {})
      },
      sub
    )
    if (!est.free && est.misses.includes('v5-gauge') && !switched && (await this.deps.switchAccount?.())) {
      return this.assertAllowed(params, count, true)
    }
    if (!est.free) {
      throw new Error(`무료 범위가 아니라 보내지 않았습니다: ${est.misses.map((m) => FREE_MISS_TEXT[m]).join(', ')}`)
    }
    return sub
  }

  private emit(): void {
    this.deps.events.emit({ type: 'queue', jobs: this.list() })
  }

  private async pump(): Promise<void> {
    if (this.running) return
    this.running = true
    let first = true
    try {
      for (;;) {
        const job = this.nextJob()
        if (!job) break
        job.status = 'running'
        this.emit()
        while (job.status === 'running' && job.done < job.total) {
          if (!first) {
            const wait = this.nextWait()
            this.current = new AbortController()
            if (wait.note) {
              job.note = `${wait.note} 중`
              job.waitUntil = this.now() + wait.ms
              job.skippable = true
              this.inBreak = true
              this.emit()
            }
            await this.sleep(wait.ms, this.current.signal)
            this.inBreak = false
            if (wait.note) {
              delete job.note
              delete job.waitUntil
              delete job.skippable
              this.emit()
            }
            if (job.status !== 'running') break
          }
          first = false
          await this.waitDailyLimit(job)
          if (job.status !== 'running') break
          if (!this.timedFrom) this.timedFrom = this.now()
          const checked = await this.takeTurn(job)
          if (job.status !== 'running') break
          // Nothing was sent for a skipped image, so the next one need not wait.
          if ((await this.runOne(job, checked)) === 'skipped') first = true
          // A Main-mode job that arrived meanwhile goes next; this job resumes after it.
          if (job.status === 'running' && job.done < job.total && this.nextJob() !== job) {
            job.status = 'pending'
            break
          }
          // Taking turns: the job goes behind the last waiting job of its group.
          if (job.status === 'running' && job.done < job.total && this.passTurn(job)) break
        }
        if (job.status === 'running') {
          job.status = 'done'
          const skipped = this.skipped.get(job.id)
          if (skipped) {
            this.deps.events.emit({ type: 'notice', level: 'info', message: `설정이 똑같은 이미지가 이미 있어 ${skipped}장은 만들지 않았습니다 (${job.label || '생성'})` })
          }
        }
        this.emit()
      }
    } finally {
      this.running = false
      this.current = null
    }
  }

  /**
   * Builds the request, fitting reference / source / mask images to the model first. The fitted
   * images are reused for every image of the job.
   */
  private async preparePayload(params: GenerationParams, seed: number, cache: Map<string, string>): Promise<NaiPayload> {
    const fit = async (key: string, make: () => Promise<string>): Promise<string> => {
      const hit = cache.get(key)
      if (hit) return hit
      const v = await make()
      cache.set(key, v)
      return v
    }
    const src = params.source
    const model = src?.maskPath ? inpaintingModel(params.model) : params.model
    const refs: PreparedRef[] = []
    for (const r of params.references ?? []) {
      if (!typeForModel(r.settings.type, model)) continue
      refs.push({ ...r.settings, imageBase64: await fit(`ref|${model}|${r.imagePath}`, async () => prepareRefImage(readFileSync(r.imagePath), model)) })
    }
    // 세부 인페인트 sends only the region (enlarged to the request size).
    const region = src?.maskPath ? src.region : undefined
    const regionKey = region ? `|${region.x},${region.y},${region.w},${region.h}` : ''
    const sourceBytes = async (): Promise<Buffer> => (region ? cropRegion(readFileSync(src!.path), region) : readFileSync(src!.path))
    const maskBytes = async (): Promise<Buffer> => {
      const mask = readFileSync(src!.maskPath!)
      if (!region) return mask
      const { width, height } = await imageSize(readFileSync(src!.path))
      return cropRegion(mask, region, { width, height })
    }
    // V5 takes transparency as it is. A picture without any is sent as before.
    const alpha = !!src && isV5(model) && (await fit(`alpha|${src.path}${regionKey}`, async () => ((await hasTransparency(await sourceBytes())) ? '1' : ''))) === '1'
    const source: PreparedSource | undefined = src
      ? {
          alpha,
          strength: src.strength,
          noise: src.noise,
          imageBase64: await fit(`src|${alpha}|${params.width}x${params.height}|${src.path}${regionKey}`, async () => prepareSourceImage(await sourceBytes(), params.width, params.height, alpha)),
          ...(src.maskPath
            ? { maskBase64: await fit(`mask|${params.width}x${params.height}|${src.maskPath}${regionKey}`, async () => prepareMask(await maskBytes(), params.width, params.height)) }
            : {})
        }
      : undefined
    const vibes: PreparedVibe[] = []
    for (const v of vibesOf(params)) {
      const vibeDeps = this.deps.vibes
      if (!vibeDeps) break
      const encoding = await fit(`vibe|${params.model}|${v.id}|${v.infoExtracted}`, async () => vibeDeps.cached(v, params.model) ?? (await vibeDeps.encode(v, params.model)))
      vibes.push({ encoding, strength: v.strength })
    }
    return buildPayload({ ...params, model }, seed, { stream: true, refs, vibes, ...(source ? { source } : {}) })
  }

  private async runOne(job: QueueJob, checked = false): Promise<'skipped' | void> {
    const spec = this.params.get(job.id)!
    const prepared = this.prepared.get(job.id) ?? new Map<string, string>()
    this.prepared.set(job.id, prepared)
    try {
      if (!checked) await this.assertAllowed(spec.base, 1)
    } catch (err) {
      job.status = 'failed'
      job.error = (err as Error).message
      return
    }
    // A fixed seed advances by one per image so a batch does not repeat the same picture.
    const params = spec.make ? spec.make() : spec.base
    const seed = params.seed === null ? randomSeed() : (params.seed + job.done + (this.skipped.get(job.id) ?? 0)) % MAX_SEED
    let payload
    try {
      payload = await this.preparePayload(params, seed, prepared)
    } catch (err) {
      job.status = 'failed'
      job.error = `레퍼런스·바이브·소스 이미지를 준비하지 못했습니다: ${(err as Error).message}`
      return
    }
    const hash = requestHash(payload, params.source)
    if (this.deps.settings.get().blockDuplicates) {
      const twin = this.deps.images.byRequest(hash).find((r) => existsSync(r.path))
      if (twin) {
        this.skipped.set(job.id, (this.skipped.get(job.id) ?? 0) + 1)
        // The image is dropped from the job. When none was made at all, the job says why.
        if (job.total > 1) job.total--
        else {
          job.status = 'failed'
          job.error = `설정이 똑같은 이미지가 이미 있어 만들지 않았습니다 · ${basename(twin.path)}. 시드나 프롬프트를 바꾸세요. 설정 › 생성에서 이 기능을 끌 수도 있습니다.`
        }
        this.emit()
        return 'skipped'
      }
    }
    const streamPreview = this.deps.settings.get().streamPreview

    const started = this.now()
    for (let attempt = 0; ; attempt++) {
      this.current = new AbortController()
      try {
        const run = this.deps.exclusive ?? ((fn) => fn())
        const signal = this.current.signal
        const png = await run(() => this.generate(
          this.deps.token(),
          payload,
          {
            onStep: (step, preview) => {
              this.deps.events.emit({
                type: 'progress',
                jobId: job.id,
                step,
                steps: payload.parameters.steps as number,
                ...(streamPreview && preview
                  ? { preview: `data:${sniffMime(preview)};base64,${Buffer.from(preview).toString('base64')}` }
                  : {})
              })
            }
          },
          signal
        ))
        const now = new Date()
        const dated = datedName(now, seed)
        const folder = dated.folder
        const stem = job.sceneId !== undefined && this.deps.sceneFileStem ? this.deps.sceneFileStem(job.sceneId) : dated.stem
        const s = this.deps.settings.get()
        // 세부 인페인트: the region result goes back into the full source image.
        const detail = params.source?.maskPath && params.source.region ? params.source : null
        let image: Uint8Array = png
        let size = { width: params.width, height: params.height }
        if (detail) {
          const sourceBuf = readFileSync(detail.path)
          image = writePngText(await composeDetail(png, sourceBuf, readFileSync(detail.maskPath!), detail.region!), readPngText(png))
          size = await imageSize(sourceBuf)
        } else if (params.source?.maskPath) {
          // Transparent source: everything outside the mask goes back to the source, alpha included.
          const sourceBuf = readFileSync(params.source.path)
          if (await hasTransparency(sourceBuf)) {
            // With its alpha sent, the answer is NovelAI's own picture. It is new in every 8 px block
            // the sent mask covers, so cutting it along the painted line could slice through new lines.
            const composed = payload.parameters.add_original_image === false
              ? await composeInpaint(png, sourceBuf, Buffer.from(payload.parameters.mask as string, 'base64'), 3)
              : await composeInpaint(png, sourceBuf, readFileSync(params.source.maskPath))
            image = writePngText(composed, readPngText(png))
          }
        }
        let file: Uint8Array = image
        let ext = '.png'
        const keepMeta = !s.stripMetadata
        if (s.saveFormat === 'webp') {
          file = await encodeImage(Buffer.from(image), { format: 'webp', quality: s.saveQuality, keepMeta, transparentLossless: s.webpTransparentLossless }, readPngText(png))
          ext = '.webp'
        } else if (!keepMeta) {
          // Re-encoding drops every text chunk and clears data hidden in the alpha channel.
          file = await encodeImage(Buffer.from(image), { format: 'png', quality: 100, keepMeta: false })
        }
        // Scene images go straight into the scene folder; others into a dated subfolder.
        const dir =
          job.sceneId !== undefined ? this.deps.saveDir(job.source, job.sceneId) : join(this.deps.saveDir(job.source), folder)
        const path = writeUnique(dir, stem, ext, file)
        const record = this.deps.images.insert({
          path,
          source: job.source,
          createdAt: now.getTime(),
          model: params.model,
          seed,
          width: size.width,
          height: size.height,
          params: { ...params, seed },
          payload: compactPayload(payload),
          requestHash: hash,
          sceneId: job.sceneId ?? null,
          ...(keepMeta ? {} : { meta: readPngText(png) })
        })
        job.done++
        this.deps.rotation?.used()
        this.generated++
        this.durations.push(this.now() - started)
        if (this.durations.length > 10) this.durations.shift()
        spec.onImage?.(record)
        this.deps.events.emit({ type: 'image', image: record })
        this.emit()
        return
      } catch (err) {
        if ((job.status as QueueJob['status']) === 'cancelled') return
        const retryable = err instanceof NaiHttpError && (err.status === 429 || err.status >= 500)
        if (!retryable || attempt >= MAX_RETRIES) {
          job.status = 'failed'
          job.error = (err as Error).message
          return
        }
        const wait = err.retryAfterMs ?? Math.min(60_000, 5_000 * 2 ** attempt)
        job.note = `요청이 몰려 ${Math.round(wait / 1000)}초 뒤 다시 시도합니다 (${attempt + 1}/${MAX_RETRIES})`
        this.emit()
        await this.sleep(wait, this.current.signal)
        job.note = undefined
        if ((job.status as QueueJob['status']) === 'cancelled') return
      }
    }
  }
}
