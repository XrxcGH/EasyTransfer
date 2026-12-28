import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { rcloneAsset, verifySha256 } from '../../scripts/fetch-rclone.mjs'

test('names the official download for each system', () => {
  expect(rcloneAsset('win32', 'x64')).toBe('rclone-v1.76.1-windows-amd64.zip')
  expect(rcloneAsset('darwin', 'arm64')).toBe('rclone-v1.76.1-osx-arm64.zip')
  expect(rcloneAsset('darwin', 'x64')).toBe('rclone-v1.76.1-osx-amd64.zip')
})

test('refuses a system it has no checksum for', () => {
  expect(() => rcloneAsset('linux', 'x64')).toThrow('linux-x64')
})

test('accepts only the expected checksum', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'et-')), 'hello')
  writeFileSync(file, 'hello')
  await expect(verifySha256(file, '0'.repeat(64))).rejects.toThrow('checksum')
  await verifySha256(file, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
})
