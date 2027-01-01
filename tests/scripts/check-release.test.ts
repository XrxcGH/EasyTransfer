import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { checkRelease } from '../../scripts/check-release.mjs'
import { tempDir } from '../helpers/engine'

function release(version = '1.1.0', listed = 'installer') {
  const folder = tempDir()
  const name = 'OverEasy-1.1.0-setup.exe'
  const sha512 = createHash('sha512').update(listed).digest('base64')
  writeFileSync(join(folder, name), 'installer')
  writeFileSync(join(folder, `${name}.blockmap`), 'map')
  writeFileSync(join(folder, 'latest.yml'), `version: ${version}\nfiles:\n  - url: ${name}\n    sha512: ${sha512}\n    size: 9\npath: ${name}\n`)
  return folder
}

test('accepts a complete release', () => { expect(checkRelease(release(), '1.1.0', ['win'])).toEqual([]) })

test.each([
  ['a missing feed', release(), ['mac'], 'latest-mac.yml is missing'],
  ['another version', release('1.0.0'), ['win'], 'latest.yml is for version 1.0.0, not 1.1.0'],
  ['another file', release('1.1.0', 'different'), ['win'], 'OverEasy-1.1.0-setup.exe does not match its hash in latest.yml']
])('refuses %s', (_what, folder, platforms, problem) => {
  expect(checkRelease(folder, '1.1.0', platforms)).toEqual([problem])
})
