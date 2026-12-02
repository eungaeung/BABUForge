import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'

/**
 * Encrypts secrets at rest. Electron passes an implementation backed by `safeStorage`
 * (DPAPI on Windows); tests pass a plain one.
 */
export interface Cipher {
  available(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
}

export type TokenState =
  | { status: 'none' }
  | { status: 'ok'; token: string }
  | { status: 'locked' }
  | { status: 'corrupt' }

/** Stores the NAI token in one encrypted file. Never writes plaintext. */
export class TokenStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  read(): TokenState {
    if (!existsSync(this.file)) return { status: 'none' }
    // If the OS keychain is unavailable, keep the file untouched so it can be read later.
    if (!this.cipher.available()) return { status: 'locked' }
    try {
      const token = this.cipher.decrypt(readFileSync(this.file))
      return token ? { status: 'ok', token } : { status: 'corrupt' }
    } catch {
      return { status: 'corrupt' }
    }
  }

  write(token: string): void {
    if (!this.cipher.available()) {
      throw new Error('OS encryption is not available, so the token cannot be stored safely.')
    }
    writeFileSync(this.file, this.cipher.encrypt(token.trim()))
  }

  clear(): void {
    rmSync(this.file, { force: true })
  }
}
