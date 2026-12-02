import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0')
}

/** `YYYY-MM-DD` folder and `YYYYMMDD_HHMMSS_<seed>` file stem, in local time. */
export function datedName(date: Date, seed: number): { folder: string; stem: string } {
  const y = date.getFullYear()
  const mo = pad(date.getMonth() + 1)
  const d = pad(date.getDate())
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return { folder: `${y}-${mo}-${d}`, stem: `${y}${mo}${d}_${time}_${seed}` }
}

/**
 * Writes a new file without ever overwriting: if the name exists, adds `_2`, `_3`, …
 * Uses the exclusive-create flag so two saves in the same second cannot race.
 */
export function writeUnique(dir: string, stem: string, ext: string, data: Uint8Array): string {
  mkdirSync(dir, { recursive: true })
  for (let i = 1; i < 10_000; i++) {
    const file = join(dir, i === 1 ? `${stem}${ext}` : `${stem}_${i}${ext}`)
    try {
      writeFileSync(file, data, { flag: 'wx' })
      return file
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  throw new Error(`저장할 파일 이름을 정하지 못했습니다: ${stem}`)
}
