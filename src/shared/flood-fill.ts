/** Pixels in RGBA order, as in a canvas ImageData. */
export interface Pixels {
  width: number
  height: number
  data: ArrayLike<number>
}

/**
 * Paint bucket: the area connected to (x, y) whose color is within `tolerance` of the color
 * there (4-neighbour scanline fill). Returns a mask, 1 = fill. Grown by one pixel so the fill
 * tucks under anti-aliased edges.
 */
export function floodMask(img: Pixels, x: number, y: number, tolerance: number): Uint8Array {
  const { width: w, height: h, data } = img
  const mask = new Uint8Array(w * h)
  const sx = Math.floor(x)
  const sy = Math.floor(y)
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return mask
  const o = (sy * w + sx) * 4
  const [r0, g0, b0, a0] = [data[o]!, data[o + 1]!, data[o + 2]!, data[o + 3]!]
  const same = (i: number): boolean => {
    const p = i * 4
    return (
      Math.abs(data[p]! - r0) <= tolerance &&
      Math.abs(data[p + 1]! - g0) <= tolerance &&
      Math.abs(data[p + 2]! - b0) <= tolerance &&
      Math.abs(data[p + 3]! - a0) <= tolerance
    )
  }
  const stack = [sy * w + sx]
  while (stack.length) {
    const start = stack.pop()!
    if (mask[start]) continue
    const row = Math.floor(start / w)
    let left = start
    while (left > row * w && !mask[left - 1] && same(left - 1)) left--
    let right = start
    while (right < row * w + w - 1 && !mask[right + 1] && same(right + 1)) right++
    let upOpen = false
    let downOpen = false
    for (let i = left; i <= right; i++) {
      mask[i] = 1
      if (row > 0) {
        const u = i - w
        const ok = !mask[u] && same(u)
        if (ok && !upOpen) stack.push(u)
        upOpen = ok
      }
      if (row < h - 1) {
        const d = i + w
        const ok = !mask[d] && same(d)
        if (ok && !downOpen) stack.push(d)
        downOpen = ok
      }
    }
  }
  // Grow by one pixel.
  const grown = mask.slice()
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const i = yy * w + xx
      if (mask[i]) continue
      if ((xx > 0 && mask[i - 1]) || (xx < w - 1 && mask[i + 1]) || (yy > 0 && mask[i - w]) || (yy < h - 1 && mask[i + w])) grown[i] = 1
    }
  }
  return grown
}
