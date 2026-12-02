import { transaction, type Db } from './db'
import { sanitizeSettings, type AppSettings } from '@shared/settings'

export class SettingsRepo {
  constructor(private readonly db: Db) {}

  get(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as {
      key: string
      value: string
    }[]
    const raw: Record<string, unknown> = {}
    for (const row of rows) {
      try {
        raw[row.key] = JSON.parse(row.value)
      } catch {
        // A corrupt row falls back to the default value.
      }
    }
    return sanitizeSettings(raw)
  }

  /** Merges the patch into the stored settings and returns the result after sanitizing. */
  update(patch: Partial<AppSettings>): AppSettings {
    const next = sanitizeSettings({ ...this.get(), ...patch })
    const upsert = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    )
    transaction(this.db, () => {
      for (const [key, value] of Object.entries(next)) upsert.run(key, JSON.stringify(value))
    })
    return next
  }
}
