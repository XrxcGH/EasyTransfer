import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const css = readFileSync('src/renderer/brand/tokens.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

test('the title bar buttons use the brand colors in both modes', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  const tokens = (name: string): string[] => [...css.matchAll(new RegExp(`--titlebar-${name}: (#\\w+)`, 'g'))].map((m) => m[1]!)
  const code = (name: string): string[] => [...main.matchAll(new RegExp(`\\b${name}: '(#\\w+)'`, 'g'))].map((m) => m[1]!)
  expect(tokens('bg')).toHaveLength(2)
  expect(code('color')).toEqual(tokens('bg'))
  expect(code('symbolColor')).toEqual(tokens('text'))
  expect(code('backgroundColor')).toEqual([looks.Dark['--bg']]) // the window before its page has loaded
})

test('styles use brand tokens, never their own colors or web addresses', () => {
  const styles = readFileSync('src/renderer/styles.css', 'utf8')
  expect(styles.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi)).toBeNull()
  for (const file of ['styles.css', 'brand/fonts.css', 'index.html']) {
    expect(readFileSync(`src/renderer/${file}`, 'utf8')).not.toMatch(/https?:\/\//)
  }
  const defined = new Set([...css.matchAll(/(--[\w-]+):/g)].map((m) => m[1]))
  const used = [...styles.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1])
  expect(used.filter((name) => !defined.has(name))).toEqual([])
})

type Color = [number, number, number, number]
const block = (selector: string): Record<string, string> => {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`No ${selector} in tokens.css`)
  return Object.fromEntries([...css.slice(start, css.indexOf('\n}', start)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}
const base = { ...block(':root'), ...block(":root[data-theme='dark']") }
const looks = {
  Dark: base, Light: { ...base, ...block(":root[data-theme='light']") }
}

function color(tokens: Record<string, string>, name: string): Color {
  const value = tokens[`--${name}`] ?? ''
  const other = /^var\(--([\w-]+)\)$/.exec(value)
  if (other) return color(tokens, other[1]!)
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as Color
  const parts = /^rgba?\(([^)]+)\)$/.exec(value)?.[1]!.split(/[\s,/]+/).map(Number)
  if (!parts || parts.some(Number.isNaN)) throw new Error(`Can't read --${name}: ${value}`)
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1]
}
const over = (top: Color, under: Color): Color => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Color
const light = (c: Color): number => {
  const [r, g, b] = c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: Color, b: Color): number => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05)

// Each pair the app shows: text, then the surfaces under it from top to bottom, then the ratio it needs.
const PAIRS: [string, string[], number][] = [
  ...['bg', 'bg-2', 'panel', 'panel-2', 'panel-hover'].map((s): [string, string[], number] => ['text', [s], 4.5]),
  ...['bg', 'bg-2', 'panel', 'panel-hover'].map((s): [string, string[], number] => ['text-2', [s], 4.5]),
  ...['bg', 'bg-2', 'panel', 'field', 'panel-hover'].map((s): [string, string[], number] => ['muted', [s], 4.5]),
  ['accent', ['bg'], 4.5], ['accent', ['panel'], 4.5], ['text', ['accent-soft', 'bg-2'], 4.5],
  ['card-head-text', ['card-head-bg'], 4.5], ['btn-primary-text', ['btn-primary-bg'], 4.5], ['btn-primary-text', ['btn-primary-hover'], 4.5],
  ['on-stop', ['stop-btn'], 4.5], ['titlebar-text', ['titlebar-bg'], 4.5],
  ['go', ['go-soft', 'bg'], 4.5], ['warn', ['warn-soft', 'bg'], 4.5], ['accent-strong', ['info-soft', 'bg'], 4.5],
  ...['info', 'warn', 'stop'].map((s): [string, string[], number] => ['text', [`${s}-soft`, 'bg'], 4.5]),
  ...['info', 'warn'].map((s): [string, string[], number] => [s, [`${s}-soft`, 'bg'], 3]), ['stop', ['stop-soft', 'bg'], 4.5],
  // The bar: its edge and the copied part against what is left. Folders on the map have the same color under their names.
  ['border-input', ['away'], 3], ['accent', ['away'], 3], ['text', ['away'], 4.5],
  ['border-input', ['field'], 3], ['border-input', ['panel'], 3], ['border-input', ['bg'], 3], ['accent', ['bg-2'], 3]
]

test.each(Object.entries(looks))('%s is readable everywhere (WCAG AA)', (_look, tokens) => {
  const weak = PAIRS.flatMap(([front, surfaces, needed]) => {
    const under = surfaces.map((s) => color(tokens, s)).reduceRight((below, top) => over(top, below))
    const ratio = contrast(over(color(tokens, front), under), under)
    return ratio < needed ? [`${front} on ${surfaces.join(' over ')}: ${ratio.toFixed(2)}, needs ${needed}`] : []
  })
  expect(weak).toEqual([])
})
