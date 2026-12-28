import { join } from 'node:path'
import { assert, check, main, saveFixture, testFolder, work } from './common.mjs'
await main(async (e) => {
  await e.connect('hidrive', 'hidrive', { scope_access: 'ro' })
  await testFolder(e, 'hidrive:')
  const files = await e.list('hidrive:', 'EasyTransfer Test', ['hidrive'])
  saveFixture('hidrive/list.json', files)
  const file = files.find((f) => !f.IsDir)
  await check('lists files with checksums', () => assert(file?.Hashes?.hidrive, 'no checksum returned'))
  await check('download matches the checksum', async () => {
    await e.call('operations/copyfile', { srcFs: 'hidrive:', srcRemote: file.Path, dstFs: work, dstRemote: 'hidrive.bin' })
    const { hash } = await e.call('operations/hashsumfile', { fs: work, remote: 'hidrive.bin', hashType: 'hidrive' })
    assert(hash === file.Hashes.hidrive, `different checksum in ${join(work, 'hidrive.bin')}`)
  })
})
