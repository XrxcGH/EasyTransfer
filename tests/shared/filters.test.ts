import { expect, test } from 'vitest'
import { isLeftOut, matches, parsePatterns } from '../../src/shared/filters'
import { entry } from '../helpers/items'

test.each([
  ['*.tmp', 'a.TMP', true], ['*.tmp', 'a.tmp.txt', false], ['a?c', 'abc', true], ['a?c', 'ac', false], ['(1).txt', '(1).txt', true],
  ['*', '', true], ['*a*b', 'xxaxxb', true], ['Caf\u00e9*', 'cafe\u0301 menu', true], ['a.c', 'abc', false]
])('%s against %s is %s', (pattern, name, expected) => { expect(matches(pattern, name)).toBe(expected) })

test('stays quick with an awkward pattern', () => {
  const start = performance.now()
  expect(matches('*a'.repeat(40) + 'b', 'a'.repeat(255))).toBe(false)
  expect(performance.now() - start).toBeLessThan(100)
})

test('reads patterns separated by commas', () => { expect(parsePatterns(' *.tmp, ~$* ,, *.tmp')).toEqual(['*.tmp', '~$*']) })

test('leaves out files by name or type, never folders', () => {
  const rule = { patterns: ['*.tmp'], types: ['.jpg'] }
  expect(isLeftOut(entry({ name: 'x.tmp' }), rule)).toBe(true)
  expect(isLeftOut(entry({ name: 'x.JPG' }), rule)).toBe(true)
  expect(isLeftOut(entry({ name: 'x.txt' }), rule)).toBe(false)
  expect(isLeftOut(entry({ name: 'x.tmp', kind: 'folder' }), rule)).toBe(false)
})
