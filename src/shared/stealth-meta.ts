/**
 * NovelAI also hides the generation data in the lowest bit of the alpha channel ("stealth
 * pnginfo"), read column by column from the top left. Removing the text chunks alone leaves it in.
 */

export const STEALTH_SIGNATURES = ['stealth_pngcomp', 'stealth_pnginfo']

/** Whether raw RGBA pixels carry hidden data. */
export function hasStealthData(rgba: Uint8Array, width: number, height: number): boolean {
  const length = STEALTH_SIGNATURES[0]!.length
  if (width * height < length * 8) return false
  let text = ''
  for (let i = 0; i < length; i++) {
    let byte = 0
    for (let b = 0; b < 8; b++) {
      const n = i * 8 + b
      const x = Math.floor(n / height)
      const y = n % height
      byte = (byte << 1) | (rgba[(y * width + x) * 4 + 3]! & 1)
    }
    text += String.fromCharCode(byte)
  }
  return STEALTH_SIGNATURES.includes(text)
}

/** Wipes the hidden data in place. The alpha of a pixel changes by 1 at most, which is not visible. */
export function wipeStealthData(rgba: Uint8Array): void {
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i]!
    rgba[i] = a < 128 ? a & 0xfe : a | 1
  }
}
