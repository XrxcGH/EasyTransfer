import type { LeaveOut, SourceEntry } from './types'

const plain = (text: string): string => text.normalize('NFC').toLowerCase()

/** Both have to be plain already, so that a long list is only prepared once. */
function fits(p: string, n: string): boolean {
  let [i, j, star, from] = [0, 0, -1, 0]
  while (j < n.length) {
    if (p[i] === '*') { star = i++; from = j } else if (i < p.length && (p[i] === '?' || p[i] === n[j])) { i++; j++ } else if (star >= 0) { i = star + 1; j = ++from } else return false
  }
  while (p[i] === '*') i++
  return i === p.length
}

/** Matches a whole name. * stands for any characters and ? for one. Upper and lower case are the same. */
export const matches = (pattern: string, name: string): boolean => fits(plain(pattern), plain(name))

/** Without a * or ?, any name that contains the text. */
export function finder(text: string): (name: string) => boolean {
  const wanted = plain(text)
  return /[*?]/.test(text) ? (name) => fits(wanted, plain(name)) : (name) => plain(name).includes(wanted)
}

export const parsePatterns = (text: string): string[] => [...new Set(text.split(',').map((p) => p.trim()).filter(Boolean))]

const GOOGLE: Record<string, string> = { document: 'Google Docs', spreadsheet: 'Google Sheets', presentation: 'Google Slides', drawing: 'Google Drawings' }

/** What people call this kind of file. Also used to choose types. */
export function typeOf(entry: SourceEntry): string {
  if (entry.kind === 'googleDoc') return GOOGLE[entry.mimeType.split('.').at(-1)!] ?? 'Other Google files'
  if (entry.kind === 'paper') return 'Dropbox Paper'
  if (entry.kind === 'unsupported') return "Can't be copied"
  return /[^.](\.[^.\s]{1,12})$/.exec(entry.name)?.[1]!.toLowerCase() ?? 'No type'
}

/** Says whether a copy skips a file. Folders are never skipped. */
export function leaver({ patterns, types }: LeaveOut): (entry: SourceEntry) => boolean {
  const [wanted, kinds] = [patterns.map(plain), new Set(types)]
  return (entry) => {
    if (entry.kind === 'folder') return false
    if (kinds.size > 0 && kinds.has(typeOf(entry))) return true
    if (wanted.length === 0) return false
    const name = plain(entry.name)
    return wanted.some((p) => fits(p, name))
  }
}
