import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { showError } from '../../components/notices'

export interface FontChoice {
  /** CSS font-family value. */
  value: string
  label: string
  /** File name of a font added in the app. */
  file?: string
}

const BASE: FontChoice[] = [
  { value: "'Malgun Gothic', sans-serif", label: '맑은 고딕' },
  { value: "'Gulim', sans-serif", label: '굴림' },
  { value: "'Dotum', sans-serif", label: '돋움' },
  { value: "'Batang', serif", label: '바탕' },
  { value: "'Gungsuh', serif", label: '궁서' },
  { value: 'sans-serif', label: '기본 고딕 (sans-serif)' },
  { value: 'serif', label: '기본 명조 (serif)' },
  { value: 'monospace', label: '고정폭 (monospace)' }
]

/** A family name of its own, so an added font never hides an installed one. */
const familyOf = (file: string): string => `BABU ${file.replace(/['"\\]/g, '')}`
const choiceOf = (file: string): FontChoice => ({ value: `'${familyOf(file)}', sans-serif`, label: file.replace(/\.[^.]+$/, ''), file })

/** Fonts made usable on this page already. */
const faces = new Map<string, FontFace>()

async function register(file: string): Promise<void> {
  if (faces.has(file)) return
  const face = new FontFace(familyOf(file), await api.fontData(file))
  await face.load()
  document.fonts.add(face)
  faces.set(file, face)
}

/**
 * Fonts for the text tool: the basics, fonts added in the app, and the system's font families
 * when the browser can list them. Added fonts are loaded while `active`, so text layers that use
 * them can be drawn again.
 */
export function useFonts(active: boolean): {
  fonts: FontChoice[]
  /** Adds a font file and returns its choice, or null when it could not be read. */
  addFont: (file: File) => Promise<FontChoice | null>
  removeFont: (file: string) => Promise<void>
} {
  const [added, setAdded] = useState<FontChoice[]>([])
  const [system, setSystem] = useState<FontChoice[]>([])
  const started = useRef(false)

  useEffect(() => {
    if (!active || started.current) return
    started.current = true
    void api
      .fonts()
      .then((files) => Promise.all(files.map((f) => register(f).then(() => choiceOf(f), () => null))))
      .then(
        (list) => setAdded(list.filter((f): f is FontChoice => f !== null)),
        (e: unknown) => showError((e as Error).message)
      )
    const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts
    query?.()
      .then((list) => {
        const families = [...new Set(list.map((f) => f.family))].sort((a, b) => a.localeCompare(b, 'ko'))
        setSystem(families.map((f) => ({ value: `'${f.replace(/'/g, '')}'`, label: f })).filter((f) => !BASE.some((b) => b.value.startsWith(f.value))))
      })
      .catch(() => undefined)
  }, [active])

  const addFont = useCallback(async (file: File): Promise<FontChoice | null> => {
    try {
      // Check that it can be used before keeping it.
      await new FontFace('babu-check', await file.arrayBuffer()).load()
    } catch {
      showError('이 글꼴 파일을 읽지 못했습니다.')
      return null
    }
    try {
      const saved = await api.addFont(file, file.name)
      await register(saved.file)
      const choice = choiceOf(saved.file)
      setAdded((l) => [...l, choice].sort((a, b) => a.label.localeCompare(b.label, 'ko')))
      return choice
    } catch (e) {
      showError((e as Error).message)
      return null
    }
  }, [])

  const removeFont = useCallback(async (file: string): Promise<void> => {
    try {
      await api.removeFont(file)
    } catch (e) {
      showError((e as Error).message)
      return
    }
    const face = faces.get(file)
    if (face) document.fonts.delete(face)
    faces.delete(file)
    setAdded((l) => l.filter((f) => f.file !== file))
  }, [])

  return { fonts: [...added, ...BASE, ...system], addFont, removeFont }
}
