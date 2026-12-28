import { expect, test } from 'vitest'
import { amounts, bytes, count } from '../../src/renderer/format'

test('writes sizes and counts the way people do', () => {
  expect([0, 999, 1000, 42_000_000, 3_140_000_000, 2.5e12].map(bytes)).toEqual(['0 bytes', '999 bytes', '1 KB', '42 MB', '3.1 GB', '2.5 TB'])
  expect([count(1, 'file'), count(1200, 'file')]).toEqual(['1 file', `${(1200).toLocaleString()} files`])
})

test('says what is copied and what is left, by size where there is one', () => {
  expect(amounts({ bytesDone: 78e6, bytesKnown: 360e6 }, 268, 1213)).toEqual(['Copied: 78 MB', 'Still to copy: 282 MB'])
  expect(amounts({ bytesDone: 10, bytesKnown: 10 }, 7, 10)).toEqual(['Copied: 10 bytes', 'Still to copy: 3 items'])
  expect(amounts({ bytesDone: 10, bytesKnown: 10 }, 10, 10)).toEqual(['Copied: 10 bytes', 'Still to copy: 0 bytes'])
  for (const none of [{ bytesDone: 0, bytesKnown: 0 }, null]) expect(amounts(none, 115, 302)).toEqual(['Done: 115 items', 'Still to copy: 187 items'])
})
