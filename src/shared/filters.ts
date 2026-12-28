import type { LeaveOut, SourceEntry } from './types'

const plain = (text: string): string => text.normalize('NFC').toLowerCase()

/** Matches a whole name. * stands for any characters and ? for one. Upper and lower case are the same. */
export function matches(pattern: string, name: string): boolean {
  const [p, n] = [plain(pattern), plain(name)]
  let [i, j, star, from] = [0, 0, -1, 0]
  while (j < n.length) {
    if (p[i] === '*') { star = i++; from = j } else if (i < p.length && (p[i] === '?' || p[i] === n[j])) { i++; j++ } else if (star >= 0) { i = star + 1; j = ++from } else return false
  }
  while (p[i] === '*') i++
  return i === p.length
}

/** Without a * or ?, any name that contains the text. */
export const finds = (text: string, name: string): boolean => (/[*?]/.test(text) ? matches(text, name) : plain(name).includes(plain(text)))

export const parsePatterns = (text: string): string[] => [...new Set(text.split(',').map((p) => p.trim()).filter(Boolean))]

const GOOGLE: Record<string, string> = { document: 'Google Docs', spreadsheet: 'Google Sheets', presentation: 'Google Slides', drawing: 'Google Drawings' }

/** What people call this kind of file. Also used to choose types. */
export function typeOf(entry: SourceEntry): string {
  if (entry.kind === 'googleDoc') return GOOGLE[entry.mimeType.split('.').at(-1)!] ?? 'Other Google files'
  if (entry.kind === 'paper') return 'Dropbox Paper'
  if (entry.kind === 'unsupported') return "Can't be copied"
  return /[^.](\.[^.\s]{1,12})$/.exec(entry.name)?.[1]!.toLowerCase() ?? 'No type'
}

export const isLeftOut = (entry: SourceEntry, { patterns, types }: LeaveOut): boolean =>
  entry.kind !== 'folder' && (types.includes(typeOf(entry)) || patterns.some((p) => matches(p, entry.name)))
