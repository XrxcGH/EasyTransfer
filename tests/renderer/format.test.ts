import { expect, test } from 'vitest'
import { bytes, count } from '../../src/renderer/format'

test('writes sizes and counts the way people do', () => {
  expect([0, 999, 1000, 42_000_000, 3_140_000_000, 2.5e12].map(bytes)).toEqual(['0 bytes', '999 bytes', '1 KB', '42 MB', '3.1 GB', '2.5 TB'])
  expect([count(1, 'file'), count(1200, 'file')]).toEqual(['1 file', `${(1200).toLocaleString()} files`])
})
