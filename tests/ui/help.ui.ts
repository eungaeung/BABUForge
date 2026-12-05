import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startApp, type TestApp } from './app'

/** Help for what the mouse rests on: it is there for every control, and shows and hides as it should. */
let app: TestApp
/** Away from everything that has help. */
const away = (): Promise<void> => app.page.mouse.move(700, 4)

beforeAll(async () => {
  app = await startApp()
  await app.api('POST', '/api/accounts', { label: '테스트', token: 'pst-ui-test' })
  await app.api('PUT', '/api/settings', { onboarded: true, delayMinMs: 0, delayMaxMs: 0, saveFormat: 'webp' })
  await app.page.getByRole('button', { name: '건너뛰기' }).click()
  for (const [kind, name] of [['characters', '애셔'], ['fragments', '머리색']] as const) await app.api('POST', `/api/${kind}`, { folderId: null, name, prompt: 'girl', content: 'a\nb' })
  await app.api('POST', '/api/tree/character/folders', { parentId: null, name: '폴더' })
  await open().getByRole('textbox', { name: '메인', exact: true }).fill('1girl')
  await open().getByRole('button', { name: /^생성/ }).click()
  await open().locator('.history .thumb').waitFor()
})
afterAll(async () => {
  expect(app?.problems).toEqual([])
  expect(app?.calls('blocked')).toEqual([])
  await app?.close()
})

const tab = (name: string): Promise<void> => app.page.getByRole('tab', { name }).click()
const open = () => app.page.locator('section.page:not([hidden])')
const tip = () => app.page.getByRole('tooltip')

/** Visible controls without help. Left out: prompt texts, the table of contents, and plain closing buttons. */
const missing = (root = 'section.page:not([hidden])'): Promise<string[]> =>
  app.page.evaluate<string[]>(`(() => {
    const plain = new Set(['닫기', '취소', '×'])
    const out = new Set()
    for (const el of document.querySelectorAll(${JSON.stringify(root)} + ' :is(button, input, select, summary, textarea, [role=separator])')) {
      if (!el.getClientRects().length || el.closest('.pe, .settings-nav, [data-help], [title], [data-held-title]')) continue
      const name = el.getAttribute('aria-label') || el.textContent.trim() || el.getAttribute('placeholder') || (el.closest('label')?.textContent ?? '').trim() || el.className
      if (!plain.has(name)) out.add(el.tagName.toLowerCase() + ': ' + name.slice(0, 60))
    }
    return [...out]
  })()`)

describe('every control has help', () => {
  it('in the top bar, the main page and its panels', async () => {
    expect(await missing('header')).toEqual([])
    for (const row of ['모델', '스텝 · 옵션']) await open().getByRole('button', { name: new RegExp(`^› ${row}`) }).click()
    await open().getByRole('button', { name: /최종 프롬프트/ }).click()
    await open().getByRole('button', { name: '작업' }).click()
    await open().getByRole('textbox', { name: '메인', exact: true }).press('Control+f')
    await open().getByPlaceholder('찾기').waitFor()
    expect(await missing()).toEqual([])
    await open().getByPlaceholder('찾기').press('Escape')

    for (const [panel, item] of [['캐릭터', '애셔'], ['조각', '머리색'], ['레퍼런스', ''], ['바이브', '']] as const) {
      // Adds the picture as reference or vibe, which opens its settings.
      if (!item) {
        await open().locator('.history .thumb').first().click({ button: 'right' })
        expect(await missing('.context-menu')).toEqual([])
        await app.page.locator('.context-menu').getByText(`${panel === '바이브' ? '바이브로' : panel} 추가`).click()
      }
      await open().getByRole('tab', { name: panel }).click()
      const row = open().locator('.ext-frame .tree-row.item').first()
      await row.waitFor()
      if (!(await open().locator('.ext-frame .item-editor').count())) await row.locator('.name').click()
      await open().locator('.ext-frame .item-editor').waitFor()
      expect([panel, await missing()]).toEqual([panel, []])
      await open().getByRole('tab', { name: panel }).click()
    }
  })

  it('in the dialogs for inpainting and metadata', async () => {
    const thumb = open().locator('.history .thumb').first()
    await thumb.click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('메타데이터 보기').click()
    await app.page.getByRole('dialog', { name: '메타데이터' }).waitFor()
    expect(await missing('.modal-backdrop')).toEqual([])
    await app.page.getByRole('button', { name: '닫기', exact: true }).last().click()

    await thumb.click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('인페인팅…').click()
    const mask = app.page.getByRole('dialog', { name: '인페인팅 마스크' })
    await mask.getByRole('button', { name: '영역' }).click()
    const r = (await mask.locator('.mask-canvas').boundingBox())!
    await app.page.mouse.move(r.x + r.width * 0.2, r.y + r.height * 0.2)
    await app.page.mouse.down()
    await app.page.mouse.move(r.x + r.width * 0.8, r.y + r.height * 0.7, { steps: 5 })
    await app.page.mouse.up()
    await mask.getByRole('button', { name: '영역 빼기' }).waitFor()
    expect(await missing('.modal-backdrop')).toEqual([])
    await mask.getByRole('button', { name: '마스크 적용' }).click()
    await open().locator('.source-card').waitFor()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: '소스 빼기' }).click()
  })

  it('in scenes', async () => {
    await tab('씬')
    // A new preset copies what is saved, half a second after the last edit: here, without a source.
    await expect.poll(async () => (await app.api<{ source?: object }>('GET', '/api/workspace/main')).source).toBeUndefined()
    // The reference and vibe from before would cost Anlas, which is blocked.
    await app.api('PUT', '/api/workspace/main', { ...(await app.api<object>('GET', '/api/workspace/main')), referenceIds: [], vibeIds: [] })
    await app.api('POST', '/api/scene-presets', { folderId: null, name: '프리셋' })
    await open().locator('.preset-crumb').click()
    await open().locator('.preset-pop').getByText('프리셋', { exact: true }).waitFor()
    expect(await missing()).toEqual([])
    await open().locator('.preset-pop').getByText('프리셋', { exact: true }).click()
    await open().getByRole('button', { name: '새 씬' }).click()
    const card = open().getByRole('button', { name: '씬 1 열기' })
    await card.waitFor()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: '씬 선택' }).click()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: '씬 선택' }).click()
    await card.click({ button: 'right' })
    await app.page.locator('.context-menu').waitFor()
    await app.page.keyboard.press('Escape')

    await card.click()
    await open().getByText('씬 전용 캐릭터').click()
    await open().getByRole('button', { name: '+ 추가' }).first().click()
    await open().getByRole('button', { name: '이 씬 1장 생성' }).click()
    await open().getByTitle('클릭: 크게 보기').first().waitFor()
    expect(await missing()).toEqual([])
    await open().getByTitle('클릭: 크게 보기').first().click()
    await app.page.locator('.lightbox').waitFor()
    expect(await missing('.lightbox')).toEqual([])
    await app.page.keyboard.press('Escape')
  })

  it('in every mode of the editor', async () => {
    await tab('메인')
    await open().locator('.history .thumb').first().click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('편집기로 보내기').click()
    await open().getByRole('button', { name: '일괄 처리', exact: true }).click()
    for (const tool of ['업스케일', '배경 제거', '형식 변환']) {
      await open().getByRole('radio', { name: tool, exact: true }).click()
      expect([tool, await missing()]).toEqual([tool, []])
    }
    for (const mode of ['디렉터', '그림']) {
      await open().getByRole('button', { name: mode, exact: true }).click()
      expect([mode, await missing()]).toEqual([mode, []])
    }
    for (const fold of await open().locator('summary').all()) await fold.click()
    await open().getByRole('button', { name: '물결' }).click()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: /^취소 \(Esc\)/ }).click()
    for (const tool of ['연필', '모자이크', '블러', '채우기', '올가미', '이동', '문자', 'G펜']) {
      await open().getByRole('button', { name: tool, exact: true }).first().click()
      expect([tool, await missing()]).toEqual([tool, []])
    }
    await open().getByRole('button', { name: '디렉터', exact: true }).click()
    for (const tool of ['색칠', '표정 변경']) {
      await open().locator('.director-tool', { hasText: tool }).click()
      expect([tool, await missing()]).toEqual([tool, []])
    }
  })

  it('in the library', async () => {
    await tab('라이브러리')
    await open().locator('.lib-folder').first().click()
    await open().locator('.lib-thumb').first().click()
    await open().locator('.lib-detail').waitFor()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: '전체 검색' }).click()
    await open().getByRole('checkbox', { name: '애셔' }).check()
    expect(await missing()).toEqual([])
  })

  it('in the settings and their dialogs', async () => {
    await tab('설정')
    await open().getByText('MCP 켜기').waitFor()
    expect(await missing()).toEqual([])
    await open().getByRole('button', { name: /^G펜:/ }).click()
    await app.page.getByRole('dialog', { name: /G펜/ }).waitFor()
    expect((await missing('.key-dialog')).filter((m) => !/Ctrl|Alt|Shift|저장|키 없애기|기본값/.test(m))).toEqual([])
    await app.page.keyboard.press('Escape')
  })
})

describe('the help window', () => {
  it('shows what something is for, how to use it and its current key', async () => {
    await tab('메인')
    await away()
    expect(await tip().count()).toBe(0)
    await open().getByRole('button', { name: /^생성/ }).hover({ position: { x: 12, y: 10 } })
    await tip().waitFor()
    expect(await tip().innerText()).toMatch(/^생성\n/)
    expect(await tip().locator('kbd').allInnerTexts()).toEqual(['Ctrl+Enter'])
    await app.api('PUT', '/api/settings', { shortcuts: { generate: 'F9' } })
    await expect.poll(() => tip().locator('kbd').allInnerTexts()).toEqual(['F9'])
    await app.api('PUT', '/api/settings', { shortcuts: {} })
    // It lies inside the window, clear of the button, and lets the mouse through.
    const [box, button] = [(await tip().boundingBox())!, (await open().getByRole('button', { name: /^생성/ }).boundingBox())!]
    const height = await app.page.evaluate<number>('innerHeight')
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(height)
    expect(box.y + box.height <= button.y || box.y >= button.y + button.height).toBe(true)
    expect(await app.page.evaluate(`getComputedStyle(document.querySelector('.help-tip')).pointerEvents`)).toBe('none')
  })

  it('leaves the rest of a menu in view', async () => {
    await open().locator('.history .thumb').first().click({ button: 'right' })
    await app.page.locator('.context-menu').getByText('인페인팅…').hover()
    await tip().waitFor()
    const [box, menu] = [(await tip().boundingBox())!, (await app.page.locator('.context-menu').boundingBox())!]
    expect(box.x + box.width <= menu.x || box.x >= menu.x + menu.width).toBe(true)
    await app.page.keyboard.press('Escape')
  })

  it('goes away with the mouse, a click, a key or scrolling', async () => {
    const button = open().getByRole('button', { name: '배치 수 증가' })
    for (const end of [away, () => app.page.mouse.down(), () => app.page.keyboard.press('Shift'), () => app.page.mouse.wheel(0, 10)]) {
      await away()
      await button.hover()
      await tip().waitFor()
      await end()
      await expect.poll(() => tip().count()).toBe(0)
      await app.page.mouse.up()
    }
  })

  it('works for what the mouse rests on after scrolling', async () => {
    await tab('설정')
    const page = open().locator('.settings')
    const r = (await page.boundingBox())!
    await app.page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await app.page.mouse.wheel(0, 600)
    await app.page.waitForTimeout(300)
    // Puts a setting under the mouse without moving it, then moves by a pixel.
    const label = open().getByText('생성 과정 미리보기')
    await label.scrollIntoViewIfNeeded()
    const at = (await label.boundingBox())!
    await app.page.mouse.move(at.x + 10, at.y + 8)
    await app.page.mouse.wheel(0, 1)
    await app.page.waitForTimeout(300)
    await app.page.mouse.move(at.x + 12, at.y + 8)
    await tip().getByText('그림이 완성되어 가는 모습').waitFor()
  })

  it('also explains buttons that are switched off', async () => {
    await tab('편집기')
    await open().getByRole('button', { name: '일괄 처리', exact: true }).click()
    await open().getByRole('radio', { name: '형식 변환', exact: true }).click()
    await open().getByRole('button', { name: '목록 비우기' }).click()
    const off = open().getByRole('button', { name: '0장 전부 변환' })
    expect(await off.isDisabled()).toBe(true)
    const r = (await off.boundingBox())!
    await away()
    await app.page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await tip().getByText('전부 실행').waitFor()
  })

  it('takes the place of the system tooltip, whose text comes back afterwards', async () => {
    await tab('설정')
    const swatch = open().getByRole('radio', { name: '풀잎' })
    await swatch.scrollIntoViewIfNeeded()
    expect(await swatch.getAttribute('title')).toBe('풀잎\n초록 주색 · 분홍 보조')
    await away()
    await swatch.hover()
    await tip().waitFor()
    expect(await tip().locator('strong').innerText()).toBe('풀잎')
    expect(await swatch.getAttribute('title')).toBeNull()
    await away()
    await expect.poll(() => swatch.getAttribute('title')).toBe('풀잎\n초록 주색 · 분홍 보조')
  })

  it('can be switched off', async () => {
    await open().getByText('마우스를 올리면 도움말 보기').click()
    await away()
    const swatch = open().getByRole('radio', { name: '풀잎' })
    await swatch.hover()
    await app.page.waitForTimeout(1000)
    expect(await tip().count()).toBe(0)
    expect(await swatch.getAttribute('title')).toBe('풀잎\n초록 주색 · 분홍 보조')
    await open().getByText('마우스를 올리면 도움말 보기').click()
  })
})
