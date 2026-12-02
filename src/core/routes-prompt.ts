import type { Hono } from 'hono'
import type { Core } from './core'
import { joinBlocks, sanitizeWorkspace } from '@shared/workspace'
import { PICK_OPEN, resolveFragments, stripPicks, type FragmentSource } from '@shared/fragments'
import { sceneNegative, scenePrompt } from '@shared/scenes'
import { buildPayload } from '@shared/nai/payload'
import { capsOf } from '@shared/nai/models'
import type { CharacterPrompt, GenerationParams } from '@shared/nai/params'
import type { FragmentSuggestion, TokenCount } from '@shared/prompt-suggest'

interface SceneInput {
  prompt?: unknown
  negativePrompt?: unknown
  ownCharactersOn?: unknown
  ownCharacters?: unknown
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

/** Tag and fragment autocomplete, and prompt token counts. */
export function promptRoutes(app: Hono, core: Core): void {
  app.get('/api/prompt/suggest-tags', (c) => {
    const limit = Math.max(1, Math.min(30, Number(c.req.query('limit')) || 12))
    try {
      return c.json(core.tags.suggest(c.req.query('q') ?? '', limit))
    } catch (err) {
      return c.json({ error: `태그 목록을 읽지 못했습니다: ${(err as Error).message}` }, 500)
    }
  })

  app.get('/api/prompt/suggest-fragments', (c) => {
    const q = (c.req.query('q') ?? '').trim().toLowerCase()
    const list: FragmentSuggestion[] = core.fragments
      .all()
      .filter((f) => f.name.toLowerCase().includes(q))
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 20)
      .map((f) => {
        const lines = f.content.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
        return { name: f.name, preview: lines[0] ?? '', lines: lines.length }
      })
    return c.json(list)
  })

  /**
   * Counts what would be sent: the base prompt with quality tags (and the scene line), and each
   * enabled character prompt. Random fragments take their first option, or the option in
   * `picks` (choice number → option index) when "최종 프롬프트" re-rolled it. With `mark`, the
   * returned texts carry pick markers so the view can show and re-roll each choice.
   */
  app.post('/api/prompt/count', async (c) => {
    const body = (await c.req.json()) as { workspace?: unknown; scene?: SceneInput; picks?: unknown; mark?: unknown }
    const ws = sanitizeWorkspace(body.workspace)
    const scene = body.scene
    const contents = new Map(core.fragments.all().map((f) => [f.name.toLowerCase(), f.content]))
    const picks = body.picks && typeof body.picks === 'object' ? (body.picks as Record<string, unknown>) : {}
    // Choice numbers run on across the base prompt, negative and characters, in that order.
    let offset = 0
    const fill = (t: string): string => {
      let used = 0
      const src: FragmentSource = {
        contents,
        nextIndex: () => 0,
        choose: (k) => {
          used = Math.max(used, k + 1)
          const v = picks[String(offset + k)]
          return typeof v === 'number' ? v : 0
        },
        mark: body.mark === true
      }
      const text = resolveFragments(t, src).text
      // Renumber this text's markers so they stay unique across texts.
      const out = offset ? text.replace(new RegExp(`${PICK_OPEN}(\\d+):`, 'g'), (_m, k: string) => `${PICK_OPEN}${offset + Number(k)}:`) : text
      offset += used
      return out
    }

    let chars: CharacterPrompt[] = core.characters.getMany(ws.characterIds).map((ch) => ({ prompt: ch.prompt, negativePrompt: ch.negativePrompt, enabled: true }))
    if (scene && scene.ownCharactersOn === true && Array.isArray(scene.ownCharacters)) {
      chars = (scene.ownCharacters as { prompt?: unknown; negativePrompt?: unknown; enabled?: unknown }[]).map((ch) => ({
        prompt: str(ch?.prompt),
        negativePrompt: str(ch?.negativePrompt),
        enabled: ch?.enabled !== false
      }))
    }
    const joined = joinBlocks(ws.blocks)
    const params: GenerationParams = {
      ...ws.params,
      prompt: fill(scene ? scenePrompt(joined, str(scene.prompt)) : joined),
      negativePrompt: fill(scene ? sceneNegative(ws.negativePrompt, str(scene.negativePrompt)) : ws.negativePrompt),
      characters: chars.filter((ch) => ch.enabled).map((ch) => ({ ...ch, prompt: fill(ch.prompt), negativePrompt: fill(ch.negativePrompt) }))
    }
    const payload = buildPayload(params, 0)
    const v4 = payload.parameters['v4_prompt'] as { caption: { base_caption: string; char_captions: { char_caption: string }[] } }
    const v4n = payload.parameters['v4_negative_prompt'] as { caption: { base_caption: string; char_captions: { char_caption: string }[] } }
    const caps = capsOf(params.model)
    try {
      const [base = 0, negative = 0, ...characters] = core.tokenCounter.count(caps.tokenizer, [
        stripPicks(v4.caption.base_caption),
        stripPicks(v4n.caption.base_caption),
        ...v4.caption.char_captions.map((x) => stripPicks(x.char_caption))
      ])
      const result: TokenCount = {
        tokenizer: caps.tokenizer,
        limit: caps.tokenLimit,
        base,
        characters,
        total: base + characters.reduce((a, b) => a + b, 0),
        negative,
        texts: {
          base: v4.caption.base_caption,
          characters: v4.caption.char_captions.map((x) => x.char_caption),
          negative: v4n.caption.base_caption,
          characterNegatives: v4n.caption.char_captions.map((x) => x.char_caption)
        }
      }
      return c.json(result)
    } catch (err) {
      return c.json({ error: `토크나이저를 읽지 못했습니다: ${(err as Error).message}` }, 500)
    }
  })
}
