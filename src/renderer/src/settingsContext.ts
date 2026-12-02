import { createContext, useContext } from 'react'
import { DEFAULT_SETTINGS, type AppSettings } from '@shared/settings'

/** The current settings, for components that are far from the page that holds them. */
export const SettingsContext = createContext<AppSettings>(DEFAULT_SETTINGS)

export const useSettings = (): AppSettings => useContext(SettingsContext)
