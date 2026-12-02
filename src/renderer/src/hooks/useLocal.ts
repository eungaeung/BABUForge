import { useEffect, useState } from 'react'

/**
 * A stored value as it is used now. Objects are filled up with new keys from the default; lists
 * and single values are taken whole. Anything of another kind than the default is ignored.
 */
function restored<T>(stored: unknown, initial: T): T {
  const isObject = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v)
  if (isObject(initial)) return isObject(stored) ? { ...initial, ...(stored as T) } : initial
  return typeof stored === typeof initial && Array.isArray(stored) === Array.isArray(initial) && stored !== null ? (stored as T) : initial
}

/** State remembered in this window's storage. Falls back to the default if storage is unavailable. */
export function useLocal<T>(key: string, initial: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : restored(JSON.parse(raw), initial)
    } catch {
      return initial
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Storage unavailable: keep it for this session only.
    }
  }, [key, value])
  return [value, setValue]
}
