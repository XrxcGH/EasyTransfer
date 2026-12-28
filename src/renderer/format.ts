const UNITS = ['KB', 'MB', 'GB', 'TB']

export function bytes(n: number): string {
  if (n < 1000) return count(Math.round(n), 'byte')
  let [value, unit] = [n / 1000, 0]
  while (value >= 999.5 && unit < UNITS.length - 1) { value /= 1000; unit++ }
  return `${value < 10 ? Number(value.toFixed(1)) : Math.round(value)} ${UNITS[unit]}`
}

export const count = (n: number, noun: string, plural = `${noun}s`): string => `${n.toLocaleString()} ${n === 1 ? noun : plural}`

export const percent = (share: number): string => (share > 0 && share < .01 ? '<1%' : `${Math.round(share * 100)}%`)

export function duration(seconds: number): string {
  if (seconds < 60) return 'less than a minute'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `about ${count(minutes, 'minute')}`
  return `about ${count(Math.round(minutes / 60), 'hour')}`
}

export const day = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
