import type { Api, Mode } from '../shared/ipc'

const KEY = 'filefall.mode' // public/theme.js reads it too

/** Dark, unless this computer has a saved choice. */
export const savedMode = (): Mode => (localStorage.getItem(KEY) === 'light' ? 'light' : 'dark')

export function applyMode(mode: Mode, api: Api): void {
  localStorage.setItem(KEY, mode)
  const { dataset, style } = document.documentElement
  dataset.theme = mode
  style.colorScheme = mode
  void api.setMode(mode).catch(() => {})
}
