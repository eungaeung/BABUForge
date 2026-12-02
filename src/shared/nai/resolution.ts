/** NovelAI resolution rules: multiples of 64, at most 3 Mi pixels per generation. */

export const RES_STEP = 64
export const RES_MIN = 64
export const MAX_PIXELS = 3 * 1024 * 1024
/** Opus free generation stays at or under 1024×1024 pixels. */
export const FREE_MAX_PIXELS = 1024 * 1024

export interface Resolution {
  width: number
  height: number
}

export const RESOLUTION_PRESETS: { label: string; width: number; height: number }[] = [
  { label: '세로', width: 832, height: 1216 },
  { label: '가로', width: 1216, height: 832 },
  { label: '정사각', width: 1024, height: 1024 },
  { label: '대형 세로', width: 1024, height: 1536 },
  { label: '대형 가로', width: 1536, height: 1024 },
  { label: '대형 정사각', width: 1472, height: 1472 },
  { label: '배경화면 세로', width: 1088, height: 1920 },
  { label: '배경화면 가로', width: 1920, height: 1088 },
  { label: '소형 세로', width: 512, height: 768 },
  { label: '소형 가로', width: 768, height: 512 },
  { label: '소형 정사각', width: 640, height: 640 }
]

export function snap64(value: number): number {
  if (!Number.isFinite(value)) return RES_MIN
  return Math.max(RES_MIN, Math.round(value / RES_STEP) * RES_STEP)
}

/**
 * Snaps both sides to 64. If the result is over the pixel limit, keeps the side the user
 * edited last and shrinks the other one in steps of 64.
 */
export function fitResolution(width: number, height: number, keep: 'width' | 'height' = 'height'): Resolution {
  let w = snap64(width)
  let h = snap64(height)
  if (w * h <= MAX_PIXELS) return { width: w, height: h }
  const maxSide = MAX_PIXELS / RES_MIN
  if (keep === 'width') {
    w = Math.min(w, maxSide)
    h = Math.max(RES_MIN, Math.floor(MAX_PIXELS / w / RES_STEP) * RES_STEP)
  } else {
    h = Math.min(h, maxSide)
    w = Math.max(RES_MIN, Math.floor(MAX_PIXELS / h / RES_STEP) * RES_STEP)
  }
  return { width: w, height: h }
}
