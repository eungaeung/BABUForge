/** Options and results for importing a NAIS3 / NAIS3 EAE backup JSON. */

export interface Nais3Summary {
  app: string
  characters: number
  characterFolders: number
  fragments: number
  fragmentFolders: number
  presets: number
  /** Distinct folder numbers used by presets. The backup has no names for them. */
  presetFolders: number
  scenes: number
  reservedScenes: number
  references: number
  promptPresets: number
  vibes: number
  vibeFolders: number
  hasMain: boolean
  /** Fragment names that already exist here and would be skipped. */
  fragmentConflicts: string[]
}

export interface Nais3ImportOptions {
  characters: boolean
  fragments: boolean
  /** Replaces the Main prompt, negative, enabled characters and parameters. */
  main: boolean
  scenes: boolean
  references: boolean
  vibes: boolean
  /** Restore scene preset folder names and nesting from the NAIS3 EAE DB file. */
  eaeFolders: boolean
  /** Path to EAE's nais3.db. Empty = the default location. */
  eaeDbPath: string
}

/** What reading the EAE DB found, shown before importing. */
export interface EaeFolderCheck {
  path: string
  ok: boolean
  error?: string
  folders: number
  /** Preset folder numbers from the backup that the DB has a name for. */
  matched: number
  /** Folder numbers the DB does not know; those fall back to "NAIS3 폴더 N". */
  missing: number[]
}

export interface Nais3ImportReport {
  characters: number
  fragments: number
  presets: number
  scenes: number
  references: number
  vibes: number
  mainReplaced: boolean
  warnings: string[]
}
