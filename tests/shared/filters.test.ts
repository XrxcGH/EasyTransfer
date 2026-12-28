import { expect, test } from 'vitest'
import { leaver, matches, parsePatterns } from '../../src/shared/filters'
import { entry } from '../helpers/items'
import { limit } from '../helpers/speed'

test.each([
  ['*.tmp', 'a.TMP', true], ['*.tmp', 'a.tmp.txt', false], ['a?c', 'abc', true], ['a?c', 'ac', false], ['(1).txt', '(1).txt', true],
  ['*', '', true], ['*a*b', 'xxaxxb', true], ['Caf\u00e9*', 'cafe\u0301 menu', true], ['a.c', 'abc', false]
])('%s against %s is %s', (pattern, name, expected) => { expect(matches(pattern, name)).toBe(expected) })

test('stays quick with an awkward pattern', () => {
  const start = performance.now()
  expect(matches('*a'.repeat(40) + 'b', 'a'.repeat(255))).toBe(false)
  expect(performance.now() - start).toBeLessThan(limit(100))
})

test('reads patterns separated by commas', () => { expect(parsePatterns(' *.tmp, ~$* ,, *.tmp')).toEqual(['*.tmp', '~$*']) })

test('leaves out files by name or type, never folders', () => {
  const isLeftOut = leaver({ patterns: ['*.tmp'], types: ['.jpg'] })
  expect(isLeftOut(entry({ name: 'x.tmp' }))).toBe(true)
  expect(isLeftOut(entry({ name: 'x.JPG' }))).toBe(true)
  expect(isLeftOut(entry({ name: 'x.txt' }))).toBe(false)
  expect(isLeftOut(entry({ name: 'x.tmp', kind: 'folder' }))).toBe(false)
})
