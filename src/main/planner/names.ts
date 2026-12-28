export type Platform = 'win32' | 'darwin'

/** Names the app gives to files it hasn't finished checking. */
export const PART_PREFIX = '.easytransfer-'

const LIMIT = 240 // of 255, leaving room for a number and an added extension
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?=\.|$)/i
const fullWidth = (c: string): string => String.fromCharCode(c.charCodeAt(0) + 0xfee0)

export function splitExtension(name: string): [base: string, extension: string] {
  const match = /^(.+)(\.[^\s.]{1,12})$/s.exec(name)
  return match ? [match[1]!, match[2]!] : [name, '']
}

function shorten(name: string, size: (text: string) => number): string {
  if (size(name) <= LIMIT) return name
  const [base, extension] = splitExtension(name)
  const room = LIMIT - size(extension)
  let kept = ''
  let used = 0
  for (const character of base) { // whole characters, so none is cut in half
    used += size(character)
    if (used > room) break
    kept += character
  }
  return kept.trimEnd() + extension
}

export function safeName(name: string, platform: Platform): { name: string; changed: boolean } {
  let safe = name
  if (platform === 'win32') {
    safe = safe.replace(/[<>:"/\\|?*]/g, fullWidth).replace(/\p{Cc}/gu, '_').replace(/[. ]+$/, '')
    safe = safe.replace(WINDOWS_RESERVED, '$1_')
  } else {
    // Finder shows ":" as "/", so both are replaced.
    safe = safe.replace(/[/:]/g, fullWidth).replaceAll('\0', '_')
    if (safe === '.' || safe === '..') safe = safe.replace(/\./g, fullWidth)
  }
  if (safe.toLowerCase().startsWith(PART_PREFIX)) safe = `_${safe}`
  safe = shorten(safe, platform === 'win32' ? (t) => t.length : (t) => Buffer.byteLength(t))
  if (safe === '') safe = '_'
  return { name: safe, changed: safe !== name }
}

/** Two names with the same key can't sit in one folder on Windows or a Mac. */
export const nameKey = (name: string): string => name.normalize('NFC').toLowerCase().normalize('NFC')

/** Finds the first number that is free for every extension, and marks those names as taken. */
export function claimNames(base: string, extensions: string[], taken: Set<string>): string[] {
  for (let n = 1; ; n++) {
    const names = extensions.map((extension) => `${base}${n === 1 ? '' : ` (${n})`}${extension}`)
    if (names.some((name) => taken.has(nameKey(name)))) continue
    for (const name of names) taken.add(nameKey(name))
    return names
  }
}
