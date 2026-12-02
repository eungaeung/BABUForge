export interface Point {
  x: number
  y: number
}

// Directions: 0 east, 1 south, 2 west, 3 north.
const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

/**
 * Outlines of the set pixels of a mask, as closed loops along pixel edges (holes are loops too).
 * The loops never cross themselves, so filling them all with the even-odd rule gives exactly the
 * mask back. Used to invert a selection.
 */
export function traceMask(mask: Uint8Array, w: number, h: number): Point[][] {
  const set = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] !== 0
  // Edges leaving each pixel corner, one bit per direction, with the set pixel on the right.
  const W = w + 1
  const edges = new Uint8Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue
      if (!set(x, y - 1)) edges[y * W + x]! |= 1
      if (!set(x + 1, y)) edges[y * W + x + 1]! |= 2
      if (!set(x, y + 1)) edges[(y + 1) * W + x + 1]! |= 4
      if (!set(x - 1, y)) edges[(y + 1) * W + x]! |= 8
    }
  }
  const loops: Point[][] = []
  for (let start = 0; start < edges.length; start++) {
    while (edges[start]) {
      const loop: Point[] = []
      let at = start
      let dir = -1
      for (;;) {
        const out = edges[at]!
        if (!out) break
        // Where two pixels touch at a corner, turning right keeps to the same pixel.
        let next = -1
        for (const turn of dir < 0 ? [0, 1, 2, 3] : [1, 0, 3]) {
          const d = (Math.max(0, dir) + turn) % 4
          if (out & (1 << d)) {
            next = d
            break
          }
        }
        if (next < 0) break
        edges[at] = out & ~(1 << next)
        // Only the corners where the line turns are kept.
        if (next !== dir) loop.push({ x: at % W, y: Math.floor(at / W) })
        dir = next
        at += DY[next]! * W + DX[next]!
        if (at === start) break
      }
      if (loop.length >= 3) loops.push(loop)
    }
  }
  return loops
}

/** Smallest whole-pixel box around the loops, inside a w×h picture. Null when it is empty. */
export function boundsOf(loops: Point[][], w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const loop of loops) {
    for (const p of loop) {
      x0 = Math.min(x0, p.x)
      y0 = Math.min(y0, p.y)
      x1 = Math.max(x1, p.x)
      y1 = Math.max(y1, p.y)
    }
  }
  const x = Math.max(0, Math.floor(x0))
  const y = Math.max(0, Math.floor(y0))
  const right = Math.min(w, Math.ceil(x1))
  const bottom = Math.min(h, Math.ceil(y1))
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : null
}
