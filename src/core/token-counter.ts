import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { Tokenizer } from '@huggingface/tokenizers'

export type TokenizerKind = 't5' | 'qwen'

const FILES: Record<TokenizerKind, { dir: string; config: boolean }> = {
  qwen: { dir: 'qwen35', config: true },
  t5: { dir: 't5', config: false }
}

/**
 * Counts prompt tokens offline with the bundled tokenizers (see resources/NOTICE.md).
 * Each tokenizer is loaded on first use; the Qwen file is large (~12 MB of JSON).
 */
export class TokenCounter {
  private readonly loaded = new Map<TokenizerKind, Tokenizer>()

  constructor(private readonly resourcesDir: string) {}

  private tokenizer(kind: TokenizerKind): Tokenizer {
    let t = this.loaded.get(kind)
    if (!t) {
      const dir = join(this.resourcesDir, 'tokenizers', FILES[kind].dir)
      const read = (name: string): object => JSON.parse(gunzipSync(readFileSync(join(dir, name))).toString('utf8')) as object
      t = new Tokenizer(read('tokenizer.json.gz'), FILES[kind].config ? read('tokenizer_config.json.gz') : {})
      this.loaded.set(kind, t)
    }
    return t
  }

  /** Token count of each text, without special tokens. Empty text counts 0. */
  count(kind: TokenizerKind, texts: string[]): number[] {
    const t = this.tokenizer(kind)
    return texts.map((s) => (s.trim() ? t.encode(s, { add_special_tokens: false }).ids.length : 0))
  }
}
