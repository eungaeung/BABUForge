import { decode } from '@msgpack/msgpack'
import JSZip from 'jszip'
import type { NaiPayload } from '@shared/nai/payload'
import type { OpusUsage, Subscription } from '@shared/nai/cost'

/** Image endpoints moved to image.novelai.net; user endpoints are served there too. */
const HOST = 'https://image.novelai.net'
export const ENDPOINTS = {
  subscription: `${HOST}/user/subscription`,
  generateStream: `${HOST}/ai/generate-image-stream`,
  generate: `${HOST}/ai/generate-image`,
  encodeVibe: `${HOST}/ai/encode-vibe`,
  augment: `${HOST}/ai/augment-image`,
  upscale: `${HOST}/ai/upscale`
} as const

/**
 * Non-OK HTTP answer. Thrown as soon as the status line arrives, so the server has not
 * started the image: retrying cannot charge twice.
 */
export class NaiHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfterMs?: number
  ) {
    super(message)
    this.name = 'NaiHttpError'
  }
}

function headers(token: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    'Content-Type': 'application/json',
    ...extra
  }
}

function retryAfterMs(res: Response): number | undefined {
  const h = res.headers.get('retry-after')
  if (!h) return undefined
  const secs = Number(h)
  if (Number.isFinite(secs)) return Math.max(0, secs * 1000)
  const at = Date.parse(h)
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now())
}

/** What the user can do about a NovelAI error status. */
export function naiErrorHint(status: number): string {
  if (status === 401) return 'NAI 토큰이 맞지 않거나 만료되었습니다. 설정 › NAI 계정에서 토큰을 다시 등록하세요.'
  if (status === 402) return 'Anlas가 부족하거나 구독이 필요한 요청입니다. 남은 Anlas와 구독을 확인하세요.'
  if (status === 403) return '이 계정으로는 쓸 수 없는 요청입니다. 구독 등급을 확인하세요.'
  if (status === 409) return '다른 요청과 겹쳐 받지 못했습니다. 잠시 후 다시 시도하세요.'
  if (status === 429) return '동시 요청 제한에 걸렸습니다. 잠시 기다렸다가 자동으로 다시 시도합니다.'
  if (status === 400) return '요청 내용이 맞지 않습니다. 해상도·프롬프트·레퍼런스 설정을 확인하세요.'
  if (status >= 500) return 'NovelAI 서버에 문제가 있습니다. 잠시 기다렸다가 자동으로 다시 시도합니다.'
  return ''
}

async function failure(res: Response, what: string): Promise<NaiHttpError> {
  const body = await res.text().catch(() => '')
  let detail = body.slice(0, 300)
  try {
    detail = (JSON.parse(body) as { message?: string }).message ?? detail
  } catch {
    // Not JSON.
  }
  const hint = naiErrorHint(res.status)
  return new NaiHttpError(`${what} 실패 (${res.status})${hint ? ` · ${hint}` : ''}${detail ? ` [${detail}]` : ''}`, res.status, retryAfterMs(res))
}

interface RawSubscription {
  tier?: number
  expiresAt?: number
  accountType?: number
  trainingStepsLeft?: { fixedTrainingStepsLeft?: number; purchasedTrainingSteps?: number }
  usage?: Partial<OpusUsage>
}

const TIERS = ['paper', 'tablet', 'scroll', 'opus'] as const

export function parseSubscription(raw: RawSubscription, nowMs = Date.now()): Subscription {
  // Non-retail accounts (staff, B2B) do not expire. Missing expiry counts as active.
  const active =
    (raw.accountType !== undefined && raw.accountType !== 0) ||
    typeof raw.expiresAt !== 'number' ||
    (raw.expiresAt > nowMs / 1000 && (raw.tier ?? 0) > 0)
  const tier = active ? (TIERS[raw.tier ?? 0] ?? 'paper') : 'paper'
  const u = raw.usage
  const usage: OpusUsage | undefined =
    tier === 'opus' &&
    u &&
    Number.isFinite(u.percent) &&
    typeof u.isNegative === 'boolean' &&
    Number.isFinite(u.timeUntilNextPercent) &&
    (u.timeUntilNextPercent ?? -1) >= 0
      ? {
          percent: u.percent!,
          purchasedPercent: Number.isFinite(u.purchasedPercent) ? u.purchasedPercent! : 0,
          isNegative: u.isNegative,
          timeUntilNextPercent: u.timeUntilNextPercent!
        }
      : undefined
  return {
    tier,
    expired: !active && (raw.tier ?? 0) > 0,
    anlas: (raw.trainingStepsLeft?.fixedTrainingStepsLeft ?? 0) + (raw.trainingStepsLeft?.purchasedTrainingSteps ?? 0),
    ...(usage ? { usage } : {})
  }
}

export async function fetchSubscription(token: string, signal?: AbortSignal): Promise<Subscription> {
  const res = await fetch(ENDPOINTS.subscription, { headers: headers(token), signal })
  if (!res.ok) throw await failure(res, '구독 정보 조회')
  return parseSubscription((await res.json()) as RawSubscription)
}

export interface StreamCallbacks {
  onStep?: (step: number, preview?: Uint8Array) => void
}

/**
 * Streaming generation. The body is a series of frames: 4-byte big-endian length, then one
 * msgpack message. `intermediate` frames carry step previews; the `final` frame carries the PNG.
 */
export async function generateStream(
  token: string,
  payload: NaiPayload,
  callbacks: StreamCallbacks = {},
  signal?: AbortSignal
): Promise<Uint8Array> {
  const res = await fetch(ENDPOINTS.generateStream, {
    method: 'POST',
    headers: headers(token, { Accept: 'application/x-msgpack' }),
    body: JSON.stringify(payload),
    signal
  })
  if (!res.ok) throw await failure(res, '이미지 생성')
  if (!res.body) throw new Error('스트리밍 응답 본문이 없습니다')
  return readFrames(res.body, callbacks)
}

export async function readFrames(body: ReadableStream<Uint8Array>, callbacks: StreamCallbacks = {}): Promise<Uint8Array> {
  const reader = body.getReader()
  let buf = new Uint8Array(0)
  let final: Uint8Array | null = null
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (value && value.length) {
        const merged = new Uint8Array(buf.length + value.length)
        merged.set(buf)
        merged.set(value, buf.length)
        buf = merged
        while (buf.length >= 4) {
          const len = ((buf[0]! << 24) | (buf[1]! << 16) | (buf[2]! << 8) | buf[3]!) >>> 0
          if (len === 0 || len > 50_000_000) throw new Error(`잘못된 스트림 프레임 길이: ${len}`)
          if (buf.length < 4 + len) break
          const msg = decode(buf.subarray(4, 4 + len)) as Record<string, unknown>
          buf = buf.slice(4 + len)
          if (msg.error || msg.message) throw new Error(`NAI 스트림 오류: ${String(msg.error ?? msg.message)}`)
          const type = msg.event_type ?? msg.event
          const image = msg.image instanceof Uint8Array ? msg.image : undefined
          if (type === 'intermediate' && typeof msg.step_ix === 'number') callbacks.onStep?.(msg.step_ix, image)
          else if (type === 'final' && image) final = image
        }
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (!final) throw new Error('스트림에서 최종 이미지를 받지 못했습니다')
  return final
}

/** Images inside a ZIP answer, in archive order. Answers that are not a ZIP are returned as is. */
async function zipImages(data: ArrayBuffer): Promise<Uint8Array[]> {
  const bytes = new Uint8Array(data)
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return [bytes]
  const zip = await JSZip.loadAsync(bytes)
  const out: Uint8Array[] = []
  for (const name of Object.keys(zip.files)) {
    const f = zip.files[name]!
    if (!f.dir && /\.(png|webp|jpe?g)$/i.test(name)) out.push(await f.async('uint8array'))
  }
  if (!out.length) throw new Error('응답에 이미지가 없습니다')
  return out
}

/**
 * Non-streaming generation (ZIP answer). Used for I2I and inpainting: the last frame of the
 * stream is the raw result before the server blends it back into the source, so inpainting
 * borders would show.
 */
export async function generateZip(token: string, payload: NaiPayload, _callbacks: StreamCallbacks = {}, signal?: AbortSignal): Promise<Uint8Array> {
  const { stream: _s, ...parameters } = payload.parameters
  const res = await fetch(ENDPOINTS.generate, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ ...payload, parameters }),
    signal
  })
  if (!res.ok) throw await failure(res, '이미지 생성')
  return (await zipImages(await res.arrayBuffer()))[0]!
}

/** Streams text-to-image; I2I and inpainting go through the ZIP endpoint (see generateZip). */
export function generateAuto(token: string, payload: NaiPayload, callbacks: StreamCallbacks = {}, signal?: AbortSignal): Promise<Uint8Array> {
  return payload.action === 'generate' ? generateStream(token, payload, callbacks, signal) : generateZip(token, payload, callbacks, signal)
}

/** Encodes an image for vibe transfer (2 Anlas). Returns the encoding as base64. */
export async function encodeVibe(token: string, imageBase64: string, informationExtracted: number, model: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(ENDPOINTS.encodeVibe, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({ image: imageBase64, information_extracted: informationExtracted, model }),
    signal
  })
  if (!res.ok) throw await failure(res, '바이브 인코딩')
  return Buffer.from(await res.arrayBuffer()).toString('base64')
}

/**
 * Director tool (`/ai/augment-image`). Only colorize and emotion take a prompt and `defry`.
 * The answer is a ZIP; its last image is the result.
 */
export async function augmentImage(
  token: string,
  req: { reqType: string; imageBase64: string; width: number; height: number; prompt?: string; defry?: number },
  signal?: AbortSignal
): Promise<Uint8Array> {
  const res = await fetch(ENDPOINTS.augment, {
    method: 'POST',
    headers: headers(token),
    body: JSON.stringify({
      req_type: req.reqType,
      image: req.imageBase64,
      width: req.width,
      height: req.height,
      ...(req.prompt !== undefined ? { prompt: req.prompt } : {}),
      ...(req.defry !== undefined ? { defry: req.defry } : {})
    }),
    signal
  })
  if (!res.ok) throw await failure(res, '디렉터 툴')
  const images = await zipImages(await res.arrayBuffer())
  return images[images.length - 1]!
}

/** 2× upscale with the V5 Curated upscaler (flat 1 Anlas). Multipart: the PNG plus a JSON part. */
export async function upscaleImage(token: string, png: Uint8Array, signal?: AbortSignal): Promise<Uint8Array> {
  const body = new FormData()
  body.append('image', new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
  body.append('request', new Blob([JSON.stringify({ image: 'image', model: 'nai-diffusion-5-curated', declared_blur_sigma: 0 })], { type: 'application/json' }))
  const res = await fetch(ENDPOINTS.upscale, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token.trim()}`, 'x-correlation-id': Math.random().toString(36).slice(2, 8), 'x-initiated-at': new Date().toISOString() },
    body,
    signal
  })
  if (!res.ok) throw await failure(res, '업스케일')
  return (await zipImages(await res.arrayBuffer()))[0]!
}
