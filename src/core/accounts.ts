import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { TokenStore, type Cipher, type TokenState } from './secrets'
import type { SettingsRepo } from './settings-repo'
import type { AccountInfo } from '@shared/settings'

/**
 * Several NovelAI accounts. Each token sits in its own encrypted file; names, order and which
 * one is in use are settings. The first account keeps the original `nai-token.bin`, so a
 * single-account setup from before carries over unchanged.
 *
 * The read / write / clear methods act on the account in use, like the single token store did.
 */
export class Accounts {
  private readonly stores = new Map<string, TokenStore>()

  constructor(
    private readonly dataDir: string,
    private readonly cipher: Cipher,
    private readonly settings: SettingsRepo
  ) {}

  list(): AccountInfo[] {
    const saved = this.settings.get().accounts
    return saved.length ? saved : [{ id: 'main', label: '계정 1' }]
  }

  activeId(): string {
    const list = this.list()
    const id = this.settings.get().activeAccount
    return list.some((a) => a.id === id) ? id : list[0]!.id
  }

  store(id: string): TokenStore {
    let s = this.stores.get(id)
    if (!s) {
      s = new TokenStore(join(this.dataDir, id === 'main' ? 'nai-token.bin' : `nai-token-${id}.bin`), this.cipher)
      this.stores.set(id, s)
    }
    return s
  }

  // ---- the account in use ----
  read(): TokenState {
    return this.store(this.activeId()).read()
  }

  write(token: string): void {
    this.store(this.activeId()).write(token)
    if (!this.settings.get().accounts.length) this.settings.update({ accounts: this.list() })
  }

  clear(): void {
    this.store(this.activeId()).clear()
  }

  // ---- managing the list ----
  add(label: string, token: string): AccountInfo {
    const list = this.list()
    // An empty first account is filled instead of adding a second one.
    const first = list.length === 1 && list[0]!.id === 'main' && this.store('main').read().status === 'none'
    const info: AccountInfo = first ? { id: 'main', label: label.trim() || '계정 1' } : { id: randomUUID().slice(0, 8), label: label.trim() || `계정 ${list.length + 1}` }
    this.store(info.id).write(token)
    const next = first ? [info] : [...list, info]
    this.settings.update({ accounts: next, activeAccount: info.id })
    return info
  }

  rename(id: string, label: string): void {
    this.settings.update({ accounts: this.list().map((a) => (a.id === id ? { ...a, label: label.trim() || a.label } : a)) })
  }

  activate(id: string): void {
    if (!this.list().some((a) => a.id === id)) throw new Error('계정을 찾을 수 없습니다')
    this.settings.update({ activeAccount: id })
  }

  remove(id: string): void {
    this.store(id).clear()
    const rest = this.list().filter((a) => a.id !== id)
    this.settings.update({ accounts: rest, ...(this.activeId() === id ? { activeAccount: rest[0]?.id ?? '' } : {}) })
  }
}
