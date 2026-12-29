import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('the Windows icon has its own drawing for each small size', () => {
  const icon = readFileSync('build/icon.ico')
  const count = icon.readUInt16LE(4)
  const sizes = Array.from({ length: count }, (_, n) => {
    const [bytes, at] = [icon.readUInt32LE(6 + n * 16 + 8), icon.readUInt32LE(6 + n * 16 + 12)]
    const png = icon.subarray(at, at + bytes)
    expect(png.subarray(1, 4).toString()).toBe('PNG')
    const listed = icon[6 + n * 16] || 256
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([listed, listed])
    return listed
  })
  expect(sizes).toEqual([16, 24, 32, 48, 256])
  expect(readFileSync('electron-builder.yml', 'utf8')).toMatch(/^win:\n(?: .*\n)*? {2}icon: build\/icon\.ico$/m)
})
