import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * SQLite through Node's built-in driver, so no native module has to be rebuilt for Electron.
 * Each migration runs once, in order, inside a transaction. The file is copied before any
 * migration runs so a failed upgrade can be rolled back by hand.
 */

export type Db = DatabaseSync

interface Migration {
  version: number
  up: string
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: `
      CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `
  },
  {
    version: 2,
    up: `
      CREATE TABLE images (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        path        TEXT NOT NULL,
        source      TEXT NOT NULL CHECK (source IN ('basic', 'scene', 'upscale', 'external')),
        created_at  INTEGER NOT NULL,
        model       TEXT,
        seed        INTEGER,
        width       INTEGER NOT NULL,
        height      INTEGER NOT NULL,
        params      TEXT,
        payload     TEXT,
        favorite    INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX images_source_created ON images (source, created_at DESC);
    `
  },
  {
    version: 3,
    up: `
      CREATE TABLE folders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        kind       TEXT NOT NULL,
        parent_id  INTEGER REFERENCES folders (id),
        name       TEXT NOT NULL,
        color      TEXT,
        collapsed  INTEGER NOT NULL DEFAULT 0,
        sort_key   INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX folders_kind_parent ON folders (kind, parent_id);

      CREATE TABLE characters (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id        INTEGER REFERENCES folders (id),
        sort_key         INTEGER NOT NULL DEFAULT 0,
        name             TEXT NOT NULL,
        prompt           TEXT NOT NULL DEFAULT '',
        negative_prompt  TEXT NOT NULL DEFAULT '',
        created_at       INTEGER NOT NULL,
        updated_at       INTEGER NOT NULL
      );
      CREATE INDEX characters_folder ON characters (folder_id);

      CREATE TABLE fragments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id   INTEGER REFERENCES folders (id),
        sort_key    INTEGER NOT NULL DEFAULT 0,
        name        TEXT NOT NULL,
        content     TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      CREATE INDEX fragments_folder ON fragments (folder_id);
    `
  },
  {
    version: 4,
    up: `
      CREATE TABLE workspaces (
        key         TEXT PRIMARY KEY,
        data        TEXT NOT NULL,
        updated_at  INTEGER NOT NULL
      );

      -- Next line for <*name> sequential picks.
      ALTER TABLE fragments ADD COLUMN seq_index INTEGER NOT NULL DEFAULT 0;

      -- Reference images (character / precise reference). Structure only in v0.1.
      CREATE TABLE refs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id   INTEGER REFERENCES folders (id),
        sort_key    INTEGER NOT NULL DEFAULT 0,
        name        TEXT NOT NULL,
        image_path  TEXT,
        settings    TEXT,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      CREATE INDEX refs_folder ON refs (folder_id);

      -- References tied to a character card, sent together when the card is on.
      CREATE TABLE character_refs (
        character_id  INTEGER NOT NULL REFERENCES characters (id) ON DELETE CASCADE,
        ref_id        INTEGER NOT NULL REFERENCES refs (id) ON DELETE CASCADE,
        sort_key      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (character_id, ref_id)
      );
    `
  },
  {
    version: 5,
    up: `
      -- Scene presets live in the folder tree. Their prompt and parameters are the workspace
      -- stored under key "preset:<id>".
      CREATE TABLE scene_presets (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id   INTEGER REFERENCES folders (id),
        sort_key    INTEGER NOT NULL DEFAULT 0,
        name        TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
      CREATE INDEX scene_presets_folder ON scene_presets (folder_id);

      CREATE TABLE scenes (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        preset_id     INTEGER NOT NULL REFERENCES scene_presets (id) ON DELETE CASCADE,
        sort_key      INTEGER NOT NULL DEFAULT 0,
        name          TEXT NOT NULL,
        prompt        TEXT NOT NULL DEFAULT '',
        width         INTEGER,
        height        INTEGER,
        own_chars_on  INTEGER NOT NULL DEFAULT 0,
        own_chars     TEXT NOT NULL DEFAULT '[]',
        reserved      INTEGER NOT NULL DEFAULT 0,
        -- Folder the scene's images are in now. Updated when the tree moves.
        dir           TEXT,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
      CREATE INDEX scenes_preset ON scenes (preset_id, sort_key);

      ALTER TABLE images ADD COLUMN scene_id INTEGER;
      CREATE INDEX images_scene ON images (scene_id, id DESC);
    `
  },
  {
    version: 6,
    up: `
      -- Scene negative, appended after the preset's negative (NAIS3 scenes carry one).
      ALTER TABLE scenes ADD COLUMN negative_prompt TEXT NOT NULL DEFAULT '';
    `
  },
  {
    version: 7,
    up: `
      CREATE TABLE images_v7 (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        path        TEXT NOT NULL,
        source      TEXT NOT NULL CHECK (source IN ('basic', 'scene', 'upscale', 'external', 'edited')),
        created_at  INTEGER NOT NULL,
        model       TEXT,
        seed        INTEGER,
        width       INTEGER NOT NULL,
        height      INTEGER NOT NULL,
        params      TEXT,
        payload     TEXT,
        favorite    INTEGER NOT NULL DEFAULT 0,
        scene_id    INTEGER
      );
      INSERT INTO images_v7 (id, path, source, created_at, model, seed, width, height, params, payload, favorite, scene_id)
        SELECT id, path, source, created_at, model, seed, width, height, params, payload, favorite, scene_id FROM images;
      DROP TABLE images;
      ALTER TABLE images_v7 RENAME TO images;
      CREATE INDEX images_source_created ON images (source, created_at DESC);
      CREATE INDEX images_scene ON images (scene_id, id DESC);
      CREATE INDEX images_path ON images (path);
    `
  },
  {
    // Paths are looked up case-insensitively (Windows); without this every lookup scanned the table.
    version: 8,
    up: `CREATE INDEX images_path_lower ON images (lower(path));`
  },
  {
    // Vibe transfer images with their settings and cached encodings ({"model|ie": base64}).
    version: 9,
    up: `
      CREATE TABLE vibes (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        folder_id       INTEGER REFERENCES folders (id),
        sort_key        INTEGER NOT NULL DEFAULT 0,
        name            TEXT NOT NULL,
        image_path      TEXT NOT NULL,
        strength        REAL NOT NULL DEFAULT 0.6,
        info_extracted  REAL NOT NULL DEFAULT 1,
        encodings       TEXT NOT NULL DEFAULT '{}',
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );
      CREATE INDEX vibes_folder ON vibes (folder_id);
    `
  },
  {
    // Prompt presets (later dropped again, see v11).
    version: 10,
    up: `
      CREATE TABLE prompt_presets (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        sort_key    INTEGER NOT NULL DEFAULT 0,
        name        TEXT NOT NULL,
        data        TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
      );
    `
  },
  {
    // Prompt presets were taken out of the app.
    version: 11,
    up: `DROP TABLE IF EXISTS prompt_presets;`
  },
  {
    // Character cards get a picture (a small copy kept in <data>/characters).
    version: 12,
    up: `ALTER TABLE characters ADD COLUMN image_path TEXT;`
  },
  {
    // What was sent for an image, to notice the same request being made again.
    version: 13,
    up: `
      ALTER TABLE images ADD COLUMN request_hash TEXT;
      CREATE INDEX images_request ON images (request_hash);
    `
  },
  {
    // The generation text of an image saved without it ("메타데이터 지우기"), for the in-app viewer.
    version: 14,
    up: `ALTER TABLE images ADD COLUMN meta TEXT;`
  }
]

export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version

let savepoint = 0

/**
 * Runs `fn` atomically. Uses a savepoint, so calls can nest: an outer import can wrap many repo
 * calls that each use `transaction` themselves, and a failure anywhere undoes all of it.
 */
export function transaction<T>(db: Db, fn: () => T): T {
  const name = `sp${++savepoint}`
  db.exec(`SAVEPOINT ${name}`)
  try {
    const out = fn()
    db.exec(`RELEASE ${name}`)
    return out
  } catch (err) {
    db.exec(`ROLLBACK TO ${name}`)
    db.exec(`RELEASE ${name}`)
    throw err
  }
}

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  migrate(db, file)
  return db
}

function currentVersion(db: Db): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined
  return row?.user_version ?? 0
}

function migrate(db: Db, file: string): void {
  const from = currentVersion(db)
  if (from > SCHEMA_VERSION) {
    throw new Error(
      `DB schema v${from} is newer than this app (v${SCHEMA_VERSION}). Update the app instead of downgrading.`
    )
  }
  const pending = MIGRATIONS.filter((m) => m.version > from)
  if (pending.length === 0) return

  if (from > 0 && file !== ':memory:' && existsSync(file)) {
    const backupDir = join(dirname(file), 'backups')
    mkdirSync(backupDir, { recursive: true })
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    copyFileSync(file, join(backupDir, `pre-migration-v${from}.db`))
  }

  for (const m of pending) {
    db.exec('BEGIN')
    try {
      db.exec(m.up)
      db.exec(`PRAGMA user_version = ${m.version}`)
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
}
