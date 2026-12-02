import { describe, expect, it } from 'vitest'
import { duplicateTags, stepWeight, tagAt, tagKeyOf } from '@shared/prompt-edit'

const apply = (text: string, e: NonNullable<ReturnType<typeof stepWeight>>): string => text.slice(0, e.start) + e.text + text.slice(e.end)

describe('weight shortcut', () => {
  it('wraps the tag at the caret as "1.1::tag ::"', () => {
    const t = '1girl, silver hair, smile'
    const e = stepWeight(t, 10, 10, 0.1)!
    expect(apply(t, e)).toBe('1girl, 1.1::silver hair ::, smile')
    expect(apply(t, e).slice(e.selStart, e.selEnd)).toBe('silver hair')
  })

  it('lowers below one and changes an existing weight', () => {
    const t = '1girl, smile'
    expect(apply(t, stepWeight(t, 9, 9, -0.1)!)).toBe('1girl, 0.9::smile ::')
    const w = '1girl, 1.1::smile ::'
    expect(apply(w, stepWeight(w, 14, 14, 0.1)!)).toBe('1girl, 1.2::smile ::')
  })

  it('removes the weight when it comes back to 1.0', () => {
    const w = 'a, 1.1::smile ::, b'
    expect(apply(w, stepWeight(w, 10, 10, -0.1)!)).toBe('a, smile, b')
  })

  it('uses the selection when there is one', () => {
    const t = 'long silver hair'
    expect(apply(t, stepWeight(t, 5, 16, 0.1)!)).toBe('long 1.1::silver hair ::')
  })

  it('finds the tag between commas and line breaks', () => {
    expect(tagAt('a,\n  b c  ,d', 6)).toEqual({ start: 5, end: 8 })
    expect(tagAt('a, , b', 3)).toBeNull()
  })
})

describe('duplicate tags', () => {
  it('compares tags without weights, brackets or underscores', () => {
    expect(tagKeyOf('1.2::Silver_Hair ::')).toBe('silver hair')
    expect(tagKeyOf('{{smile}}')).toBe('smile')
  })

  it('finds tags used more than once across boxes, ignoring comments and fragments', () => {
    const d = duplicateTags(['1girl, smile, <hair>', '# smile\nsolo, 1.1::smile ::', '1girl'])
    expect([...d].sort()).toEqual(['1girl', 'smile'])
  })
})
