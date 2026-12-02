import { app } from 'electron'

/** Run by the UI tests (`npm run test:ui`). Never in the installed app. */
export const uiTest = !app.isPackaged && !!process.env['BABU_UI_TEST']

/** A run without a person: no questions, no Windows notifications, no waiting while in the background. */
export const automated = uiTest || !!process.env['BABU_SMOKE']

/**
 * Automated runs use their own data folder and skip the single-instance lock, so they never touch
 * (or get blocked by) a copy the user has open.
 */
export const automatedDataDir = automated ? process.env['BABU_DATA_DIR'] : undefined

if (uiTest && !automatedDataDir) throw new Error('BABU_UI_TEST needs BABU_DATA_DIR')
