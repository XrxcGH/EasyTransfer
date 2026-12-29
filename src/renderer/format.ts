import type { Progress } from '../shared/types'

export type Sizes = Pick<Progress, 'bytesDone' | 'bytesKnown'>

const UNITS = ['KB', 'MB', 'GB', 'TB']

export function bytes(n: number): string {
  if (n < 1000) return count(Math.round(n), 'byte')
  let [value, unit] = [n / 1000, 0]
  while (value >= 999.5 && unit < UNITS.length - 1) { value /= 1000; unit++ }
  return `${value < 10 ? Number(value.toFixed(1)) : Math.round(value)} ${UNITS[unit]}`
}

export const count = (n: number, noun: string, plural = `${noun}s`): string => `${n.toLocaleString()} ${n === 1 ? noun : plural}`

/** What is copied and what is left. Google files have no size, so once only they are left, they are counted. */
export function amounts(sizes: Sizes | null, done: number, total: number): [string, string] {
  const items = count(total - done, 'item')
  if (!sizes || sizes.bytesKnown === 0) return [`Done: ${count(done, 'item')}`, `Still to copy: ${items}`]
  const left = Math.max(0, sizes.bytesKnown - sizes.bytesDone)
  return [`Copied: ${bytes(sizes.bytesDone)}`, `Still to copy: ${left === 0 && done < total ? items : bytes(left)}`]
}

export const percent = (share: number): string => (share > 0 && share < .01 ? '<1%' : `${Math.round(share * 100)}%`)

export function duration(seconds: number): string {
  if (seconds < 60) return 'less than a minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `about ${count(minutes, 'minute')}`
  return `about ${count(Math.round(minutes / 60), 'hour')}`
}

export const day = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
