/** Row layout of a picture grid, so only the rows near the view need to be drawn. */

export interface RowLayout {
  /** Top of each row, in pixels. */
  tops: number[]
  /** Height of each row (its tallest picture). */
  heights: number[]
  total: number
}

/** `ratios` is width / height of each picture. */
export function layoutRows(ratios: number[], columns: number, width: number, gap: number): RowLayout {
  const cols = Math.max(1, columns)
  const cell = Math.max(1, (width - (cols - 1) * gap) / cols)
  const tops: number[] = []
  const heights: number[] = []
  let y = 0
  for (let i = 0; i < ratios.length; i += cols) {
    let tallest = 0
    for (let k = i; k < Math.min(ratios.length, i + cols); k++) tallest = Math.max(tallest, cell / (ratios[k]! > 0 ? ratios[k]! : 1))
    tops.push(y)
    heights.push(tallest)
    y += tallest + gap
  }
  return { tops, heights, total: Math.max(0, y - gap) }
}

/** First row and the one after the last row that touch the span from `from` to `to`. */
export function rowsBetween({ tops, heights }: RowLayout, from: number, to: number): [number, number] {
  // First row whose bottom is below `from`.
  let lo = 0
  let hi = tops.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (tops[mid]! + heights[mid]! < from) lo = mid + 1
    else hi = mid
  }
  let end = lo
  while (end < tops.length && tops[end]! <= to) end++
  return [lo, end]
}
