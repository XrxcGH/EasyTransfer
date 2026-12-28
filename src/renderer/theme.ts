import type { Api, Mode, Theme } from '../shared/ipc'

export interface Look { theme: Theme; mode: Mode }

/** Iris in Dark mode, unless this computer has a saved choice. */
export const savedTheme = (): Look => ({
  theme: localStorage.getItem('easytransfer.themeColors') === 'graphite' ? 'graphite' : 'iris',
  mode: localStorage.getItem('easytransfer.theme') === 'light' ? 'light' : 'dark'
})

export function applyTheme({ theme, mode }: Look, api: Api): void {
  localStorage.setItem('easytransfer.themeColors', theme)
  localStorage.setItem('easytransfer.theme', mode)
  const { dataset, style } = document.documentElement
  dataset.theme = mode
  style.colorScheme = mode
  if (theme === 'graphite') dataset.themeColors = theme; else delete dataset.themeColors
  void api.setTheme(theme, mode).catch(() => {})
}
