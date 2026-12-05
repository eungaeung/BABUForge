import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type TestApp } from './app'

/**
 * Clicks through the main flows of the built app, the way a person would. NovelAI is faked
 * (fake-outside.cjs). The tests share one app and build on each other, so they run in order.
 */
let app: TestApp

beforeAll(async () => {
  app = await startApp()
})
afterAll(async () => {
  await app?.close()
})
// Every flow must end without console errors, failed requests or anything sent elsewhere.
afterEach(() => {
  expect(app.problems.splice(0)).toEqual([])
  expect(app.calls('blocked')).toEqual([])
  expect(app.calls('trash')).toEqual([])
})

const tab = (name: string): Promise<void> => app.page.getByRole('tab', { name }).click()
/** The page of the open tab; the others stay in the document, hidden. */
const open = () => app.page.locator('section.page:not([hidden])')
const toasts = () => app.page.locator('.toast')

/** Every picture below a folder. */
function pictures(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && /\.(png|webp|jpe?g)$/.test(f.name))
    .map((f) => join(f.parentPath, f.name))
}
const mainDir = (): string => join(app.dir, 'pictures', 'BABUForge', 'basic')

describe('first start', () => {
  it('registers the account and introduces the app', async () => {
    const guide = app.page.getByRole('dialog', { name: '처음 설정' })
    await guide.getByPlaceholder('pst-로 시작하는 토큰').fill('pst-ui-test')
    await guide.getByRole('button', { name: '등록' }).click()
    await guide.getByText('토큰이 등록되어 있습니다.').waitFor()
    for (let i = 0; i < 3; i++) await guide.getByRole('button', { name: '다음' }).click()
    await guide.getByText('프롬프트를 적고 이미지를 만듭니다.').waitFor()
    await guide.getByRole('button', { name: '시작하기' }).click()
    await guide.waitFor({ state: 'detached' })
    await app.page.getByText('1,234').first().waitFor()
    // No waiting between the pictures of this test.
    await app.api('PUT', '/api/settings', { delayMinMs: 0, delayMaxMs: 0 })
  })

  it('opens every tab with Ctrl+1 to 5, also with nothing in it', async () => {
    for (const [i, name] of ['메인', '씬', '편집기', '라이브러리', '설정', '메인'].entries()) {
      await app.page.keyboard.press(`Control+${(i % 5) + 1}`)
      await expect.poll(() => app.page.getByRole('tab', { name }).getAttribute('aria-selected')).toBe('true')
      await app.page.waitForTimeout(400)
    }
    expect(await app.page.locator('.notice-card').count()).toBe(0)
  })
})

describe('main', () => {
  it('makes a picture, shows it and saves it', async () => {
    await open().getByRole('textbox', { name: '메인', exact: true }).fill('1girl, silver hair')
    await open().getByRole('button', { name: /^생성/ }).click()
    await open().locator('.history .thumb').waitFor()
    expect(app.calls('generate')).toMatchObject([{ width: 832, height: 1216, input: expect.stringContaining('1girl, silver hair') }])
    const files = pictures(mainDir())
    expect(files).toHaveLength(1)
    expect(await sharp(files[0]).metadata()).toMatchObject({ width: 832, height: 1216 })
  })

  it('makes a batch with the keyboard, and the arrow keys step through the history', async () => {
    const count = open().getByRole('textbox', { name: '배치 수' })
    await count.fill('2')
    await open().getByRole('textbox', { name: '메인', exact: true }).press('Control+Enter')
    await expect.poll(() => open().locator('.history .thumb').count(), { timeout: 10_000 }).toBe(3)
    await count.fill('1')
    const thumbs = open().locator('.history .thumb')
    await thumbs.first().click()
    await app.page.keyboard.press('ArrowRight')
    expect(await thumbs.nth(1).getAttribute('class')).toContain('active')
    await app.page.keyboard.press('ArrowLeft')
    expect(await thumbs.first().getAttribute('class')).toContain('active')
  })

  it('lists the history without overlap, and folds it on request', async () => {
    const thumbs = open().locator('.history .thumb')
    // The first thumbnail and the one under it in the same column.
    const pair = async (): Promise<{ top: number; height: number; below: number }> => {
      const boxes = await thumbs.evaluateAll((els) => els.map((e) => ({ x: e.getBoundingClientRect().x, y: e.getBoundingClientRect().y, height: e.getBoundingClientRect().height })))
      const first = boxes[0]!
      const below = boxes.find((b) => b.x === first.x && b.y > first.y)!
      return { top: first.y, height: first.height, below: below.y }
    }
    const unfolded = await pair()
    expect(unfolded.below).toBeGreaterThanOrEqual(unfolded.top + unfolded.height)
    const history = open().locator('.history')
    await history.getByRole('button', { name: '접기', exact: true }).click()
    const folded = await pair()
    expect(folded.below - folded.top).toBeLessThan(folded.height * 0.6)
    await history.getByRole('button', { name: '펼치기', exact: true }).click()
    expect((await pair()).below).toBeGreaterThanOrEqual(unfolded.top + unfolded.height)
  })

  it('does not make the same picture twice', async () => {
    await open().getByRole('button', { name: /^› 시드/ }).waitFor()
    await open().getByPlaceholder('랜덤').fill('4242')
    const before = app.calls('generate').length
    const generate = open().getByRole('button', { name: /^생성/ })
    await generate.click()
    await expect.poll(() => app.calls('generate').length, { timeout: 10_000 }).toBe(before + 1)
    await expect.poll(() => open().locator('.history .thumb').count(), { timeout: 10_000 }).toBe(4)
    await generate.click()
    const notice = app.page.locator('.notice-card.error')
    await notice.waitFor()
    expect(await notice.innerText()).toContain('같은')
    expect(app.calls('generate')).toHaveLength(before + 1)
    await notice.getByRole('button', { name: '닫기' }).click()
    await open().getByPlaceholder('랜덤').fill('')
  })
})

describe('prompt editor', () => {
  const aligned = `(() => {
    const out = []
    for (const pe of document.querySelectorAll('section.page:not([hidden]) .pe')) {
      const a = getComputedStyle(pe.querySelector('.pe-layer')), b = getComputedStyle(pe.querySelector('.pe-input'))
      if (!pe.getClientRects().length) continue
      for (const p of ['fontFamily', 'fontSize', 'lineHeight', 'letterSpacing', 'paddingLeft', 'paddingTop', 'whiteSpace', 'overflowWrap', 'tabSize']) {
        if (a[p] !== b[p]) out.push(p + ': ' + a[p] + ' / ' + b[p])
      }
      const wa = pe.querySelector('.pe-layer').clientWidth, wb = pe.querySelector('.pe-input').clientWidth
      if (wa !== wb) out.push('width: ' + wa + ' / ' + wb)
      out.push('checked')
    }
    return out
  })()`

  it('keeps the text and its colours in line, on the main page and for characters', async () => {
    const box = open().getByRole('textbox', { name: '메인', exact: true })
    await box.fill(Array.from({ length: 60 }, (_, i) => `{{tag ${i}}}, 1.2::긴 태그 ${i}::, [weak]`).join(', '))
    const main = await app.page.evaluate<string[]>(aligned)
    expect(new Set(main)).toEqual(new Set(['checked']))

    await open().getByRole('tab', { name: '캐릭터' }).click()
    await app.api('POST', '/api/characters', { folderId: null, name: '애셔' })
    await open().getByText('애셔', { exact: true }).first().click()
    const prompt = open().getByRole('textbox', { name: '캐릭터 프롬프트', exact: true })
    await prompt.fill('girl, {silver hair}, 1.3::red eyes::, '.repeat(20))
    const both = await app.page.evaluate<string[]>(aligned)
    expect(new Set(both)).toEqual(new Set(['checked']))
    expect(both.length).toBeGreaterThan(main.length)
    await open().getByRole('tab', { name: '캐릭터' }).click()
    await box.fill('1girl, silver hair')
  })

  it('changes the weight of a tag and undoes it', async () => {
    const box = open().getByRole('textbox', { name: '메인', exact: true })
    await box.focus()
    await box.press('End')
    await box.press('Control+ArrowUp')
    expect(await box.inputValue()).toContain('1.1::silver hair')
    await box.press('Control+z')
    expect(await box.inputValue()).toBe('1girl, silver hair')
    await box.press('Escape')
  })
})

describe('scenes', () => {
  it('makes the reserved pictures of every scene in its own folder', async () => {
    await tab('씬')
    // Edits are saved half a second after the last one; a new preset copies what is saved.
    await expect
      .poll(async () => {
        const main = await app.api<{ blocks: { text: string }[]; params: { seed: number | null } }>('GET', '/api/workspace/main')
        return [main.blocks[0]?.text, main.params.seed]
      })
      .toEqual(['1girl, silver hair', null])
    const preset = await app.api<{ id: number }>('POST', '/api/scene-presets', { folderId: null, name: '테스트 프리셋' })
    expect(preset.id).toBeGreaterThan(0)
    await open().locator('.preset-crumb').click()
    await open().locator('.preset-pop').getByText('테스트 프리셋').click()
    for (const n of [1, 2]) {
      await open().getByRole('button', { name: '새 씬' }).click()
      await open().getByRole('button', { name: `씬 ${n} 열기` }).waitFor()
    }
    await open().getByRole('button', { name: '전체 예약 +1' }).click()
    await open().getByRole('button', { name: '예약 증가' }).first().click()
    const before = app.calls('generate').length
    await open().getByRole('button', { name: /^예약 3장 생성/ }).click()
    await expect.poll(() => app.calls('generate').length, { timeout: 15_000 }).toBe(before + 3)
    await open().getByText('2장', { exact: true }).waitFor()
    await open().getByText('1장', { exact: true }).waitFor()
    const files = pictures(join(app.dir, 'pictures', 'BABUForge', 'scenes'))
    expect(files.filter((f) => f.includes('씬 1'))).toHaveLength(2)
    expect(files.filter((f) => f.includes('씬 2'))).toHaveLength(1)
  })

  it('shows them large, and favorites one with F', async () => {
    await open().getByRole('button', { name: '씬 1 열기' }).click()
    await open().getByTitle('클릭: 크게 보기').first().click()
    const viewer = app.page.locator('.lightbox')
    await viewer.waitFor()
    await app.page.keyboard.press('f')
    await expect.poll(() => viewer.getByRole('button', { name: '즐겨찾기' }).getAttribute('aria-pressed')).toBe('true')
    await app.page.keyboard.press('Escape')
    await viewer.waitFor({ state: 'detached' })
  })

  it('comes back to the list where it was scrolled, with the search kept', async () => {
    await open().getByRole('button', { name: '‹ 씬 목록' }).click()
    const tree = await app.api<{ items: { id: number; name: string }[] }>('GET', '/api/tree/scene_preset')
    const presetId = tree.items.find((p) => p.name === '테스트 프리셋')!.id
    for (let n = 3; n <= 40; n++) await app.api('POST', '/api/scenes', { presetId, name: `씬 ${n}` })
    await open().getByRole('button', { name: '씬 40 열기' }).waitFor()
    const grid = open().locator('.scene-grid')
    await grid.evaluate((el) => (el.scrollTop = el.scrollHeight))
    const top = await grid.evaluate((el) => el.scrollTop)
    expect(top).toBeGreaterThan(200)
    await open().getByRole('button', { name: '씬 39 열기' }).click()
    await open().getByRole('button', { name: '‹ 씬 목록' }).click()
    await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBe(top)

    await open().getByRole('textbox', { name: '씬 이름 검색' }).fill('씬 3')
    await open().getByRole('button', { name: '씬 33 열기' }).click()
    await open().getByRole('button', { name: '‹ 씬 목록' }).click()
    expect(await open().getByRole('textbox', { name: '씬 이름 검색' }).inputValue()).toBe('씬 3')
    await open().getByRole('textbox', { name: '씬 이름 검색' }).fill('')
  })

  it('scrolls a long preset list inside the picker, clear of the sync button', async () => {
    for (let n = 1; n <= 30; n++) await app.api('POST', '/api/scene-presets', { folderId: null, name: `긴 목록 ${n}` })
    await open().locator('.preset-crumb').click()
    const pop = open().locator('.preset-pop')
    await pop.getByText('긴 목록 30').waitFor({ state: 'attached' })
    const list = await pop.locator('> .tree').boundingBox()
    const foot = await pop.locator('> .row.spread').boundingBox()
    const button = await pop.getByRole('button', { name: '모든 프리셋 동기화' }).boundingBox()
    const box = await pop.boundingBox()
    expect(list!.y + list!.height).toBeLessThanOrEqual(foot!.y)
    expect(button!.y + button!.height).toBeLessThanOrEqual(box!.y + box!.height)
    expect(await pop.locator('> .tree').evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await open().locator('.preset-crumb').click()
  })
})

describe('editor', () => {
  /** How many pixels of a file differ from another by more than compression noise. */
  const changed = async (a: string, b: string): Promise<number> => {
    const [x, y] = await Promise.all([a, b].map((f) => sharp(f).removeAlpha().raw().toBuffer()))
    let n = 0
    for (let i = 0; i < x!.length; i += 3) if (Math.abs(x![i]! - y![i]!) + Math.abs(x![i + 1]! - y![i + 1]!) + Math.abs(x![i + 2]! - y![i + 2]!) > 60) n++
    return n
  }
  const canvasBox = async (): Promise<{ x: number; y: number; width: number; height: number }> => (await open().locator('.paint-canvas').boundingBox())!
  const line = async (y: number): Promise<void> => {
    const r = await canvasBox()
    await app.page.mouse.move(r.x + r.width * 0.3, r.y + r.height * y)
    await app.page.mouse.down()
    await app.page.mouse.move(r.x + r.width * 0.7, r.y + r.height * y, { steps: 12 })
    await app.page.mouse.up()
  }

  it('draws, undoes, redoes and saves a copy next to the picture', async () => {
    await tab('메인')
    await open().locator('.history .thumb').last().click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('편집기로 보내기').click()
    await open().getByRole('button', { name: '그림', exact: true }).click()
    await open().getByRole('toolbar', { name: '그림 도구' }).waitFor()
    await expect.poll(async () => (await canvasBox())?.width ?? 0).toBeGreaterThan(50)
    await app.page.keyboard.press('b')
    await line(0.3)
    await line(0.6)
    await app.page.keyboard.press('Control+z')
    await app.page.keyboard.press('Control+z')
    await app.page.keyboard.press('Control+y')
    // Keys on another tab must not reach the drawing.
    await tab('라이브러리')
    await app.page.keyboard.press('Control+z')
    await tab('편집기')
    await app.page.keyboard.press('Control+s')
    await toasts().getByText('저장했습니다').waitFor()
    const copy = pictures(mainDir()).find((f) => f.includes('_edit'))!
    const pixels = await changed(copy.replace('_edit', ''), copy)
    // One line of about 333 × 12 pixels, not two and not none.
    expect(pixels).toBeGreaterThan(2000)
    expect(pixels).toBeLessThan(7000)
    expect(await sharp(copy).metadata()).toMatchObject({ width: 832, height: 1216 })
  })

  it('paints only inside a selection, moves it, and puts it back', async () => {
    const r = await canvasBox()
    await app.page.keyboard.press('r')
    await app.page.mouse.move(r.x + r.width * 0.4, r.y + r.height * 0.7)
    await app.page.mouse.down()
    await app.page.mouse.move(r.x + r.width * 0.6, r.y + r.height * 0.8, { steps: 8 })
    await app.page.mouse.up()
    await open().locator('.paint-selbar', { hasText: '선택 영역' }).waitFor()
    await open().locator('.paint-selbar').getByRole('button', { name: '채우기' }).click()
    await app.page.keyboard.press('v')
    await app.page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.75)
    await app.page.mouse.down()
    await app.page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.5, { steps: 8 })
    await app.page.mouse.up()
    await open().getByRole('button', { name: '놓기 (Enter)' }).waitFor()
    await app.page.keyboard.press('Escape')
    await open().getByRole('button', { name: '놓기 (Enter)' }).waitFor({ state: 'detached' })
    await app.page.keyboard.press('Control+d')
    await open().locator('.paint-selbar', { hasText: '선택 영역' }).waitFor({ state: 'detached' })
  })
})

describe('library', () => {
  it('moves a picture into a folder and back', async () => {
    await tab('라이브러리')
    // Pictures are in a folder per day; a new folder goes next to them.
    await open().locator('.lib-folder').first().click()
    const thumbs = open().locator('.lib-thumb')
    await thumbs.first().waitFor()
    const before = await thumbs.count()
    expect(before).toBe(pictures(mainDir()).length)
    await open().getByRole('button', { name: '+ 새 폴더' }).click()
    const naming = app.page.locator('.modal-backdrop')
    await naming.getByRole('textbox').fill('모음')
    await naming.getByRole('button', { name: '만들기' }).click()
    const folder = open().locator('.lib-folder', { hasText: '모음' })
    await thumbs.first().dragTo(folder)
    await toasts().getByText('1개를 옮겼습니다').waitFor()
    await expect.poll(() => thumbs.count()).toBe(before - 1)
    expect(pictures(mainDir()).filter((f) => f.includes('모음'))).toHaveLength(1)
    await toasts().getByRole('button', { name: '되돌리기' }).click()
    await expect.poll(() => thumbs.count()).toBe(before)
    expect(pictures(mainDir()).filter((f) => f.includes('모음'))).toEqual([])
  })

  it('deletes a picture and brings it back', async () => {
    const thumbs = open().locator('.lib-thumb')
    const before = await thumbs.count()
    const files = pictures(mainDir()).length
    await thumbs.first().click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('삭제 (휴지통으로)').click()
    await app.page.locator('.context-menu').getByText('한 번 더 누르면 삭제').click()
    await expect.poll(() => thumbs.count()).toBe(before - 1)
    expect(pictures(mainDir())).toHaveLength(files - 1)
    await toasts().getByRole('button', { name: '되돌리기' }).click()
    await expect.poll(() => thumbs.count()).toBe(before)
    expect(pictures(mainDir())).toHaveLength(files)
  })

  it('finds pictures by characters chosen from the list', async () => {
    // One picture with each of two characters, and one with both.
    const { items } = await app.api<{ items: { id: number; name: string }[] }>('GET', '/api/tree/character')
    const asher = items.find((c) => c.name === '애셔')!.id
    const { id: mir } = await app.api<{ id: number }>('POST', '/api/characters', { folderId: null, name: '미르', prompt: 'boy' })
    const workspace = await app.api<object>('GET', '/api/workspace/main')
    for (const characterIds of [[asher], [mir], [asher, mir]]) {
      const before = app.calls('generate').length
      await app.api('POST', '/api/generate', { workspace: { ...workspace, characterIds }, key: 'main', count: 1 })
      await expect.poll(() => app.calls('generate').length, { timeout: 10_000 }).toBe(before + 1)
    }
    await open().getByRole('button', { name: '전체 검색' }).click()
    const thumbs = open().locator('.lib-thumb')
    const list = open().locator('.char-filter')
    await list.getByRole('checkbox', { name: '애셔' }).check()
    await expect.poll(() => thumbs.count()).toBe(2)
    // Found by its name, switched on with Enter.
    await list.getByLabel('캐릭터 찾기').fill('미')
    await expect.poll(() => list.getByRole('checkbox').count()).toBe(1)
    await list.getByLabel('캐릭터 찾기').press('Enter')
    await expect.poll(() => thumbs.count()).toBe(3)
    await list.getByRole('button', { name: '모두 함께' }).click()
    await expect.poll(() => thumbs.count()).toBe(1)
    await list.getByRole('button', { name: '모두 해제' }).click()
    await expect.poll(() => thumbs.count()).toBeGreaterThan(3)
  })
})

describe('a downloaded update', () => {
  it('shows what is new once, as text only', async () => {
    const notes = '<h3>생성</h3><ul><li>새 <b>기능</b></li></ul><p>고침<img src="https://example.com/x.png"><script>document.title=2</script></p>'
    const state = { supported: true, current: '0.0.1', ready: '9.9.9', available: { version: '9.9.9', notes } }
    await app.page.route('**/api/update', (r) => r.fulfill({ json: state, headers: { 'access-control-allow-origin': '*' } }))
    const title = await app.page.title()
    const dialog = app.page.getByRole('dialog', { name: '업데이트 내용' })
    await app.page.reload()
    await dialog.waitFor()
    expect(await dialog.locator('.release-notes-body > *').allInnerTexts()).toEqual(['생성', '새 기능', '고침'])
    expect(await app.page.title()).toBe(title)
    await dialog.getByRole('button', { name: /^나중에/ }).click()
    await dialog.waitFor({ state: 'detached' })

    await app.page.reload()
    await app.page.getByText('새 버전 9.9.9').waitFor()
    expect(await dialog.count()).toBe(0)
    await tab('설정')
    await open().getByRole('button', { name: '바뀐 내용 보기' }).click()
    await dialog.waitFor()
    await dialog.getByRole('button', { name: /^나중에/ }).click()
    await app.page.unroute('**/api/update')
  })
})

describe('shortcuts', () => {
  it('can be changed on the drawn keyboard and by pressing a key', async () => {
    await tab('설정')
    await open().getByRole('button', { name: /^G펜: B\./ }).click()
    const dialog = app.page.getByRole('dialog', { name: '단축키 바꾸기: G펜' })
    // Taken by the pencil: said before saving.
    await dialog.locator('[data-code="KeyP"]').click()
    await dialog.getByText('저장하면 이 키를 쓰던 단축키가 "없음"이 됩니다: 연필').waitFor()
    // App shortcuts are off in here, so this is only a key.
    await app.page.keyboard.press('Control+2')
    expect(await app.page.getByRole('tab', { name: '설정' }).getAttribute('aria-selected')).toBe('true')
    await dialog.getByText('씬 탭').waitFor()
    await app.page.keyboard.press('q')
    await dialog.locator('.key-now', { hasText: /^Q$/ }).waitFor()
    await dialog.getByRole('button', { name: '저장' }).click()
    await dialog.waitFor({ state: 'detached' })
    await open().getByRole('button', { name: /^G펜: Q\./ }).waitFor()

    // The page was loaded again: the history starts empty, and so does the editor.
    await tab('메인')
    await open().locator('.history').getByText('전체', { exact: true }).click()
    await open().locator('.history .thumb').first().click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('편집기로 보내기').click()
    const pen = open().getByRole('button', { name: 'G펜' })
    await pen.waitFor()
    await app.page.keyboard.press('e')
    expect(await pen.getAttribute('aria-pressed')).toBe('false')
    await app.page.keyboard.press('b')
    expect(await pen.getAttribute('aria-pressed')).toBe('false')
    await app.page.keyboard.press('q')
    expect(await pen.getAttribute('aria-pressed')).toBe('true')
    expect(await pen.getAttribute('title')).toMatch(/^G펜 \(Q\)\n/)
  })
})
