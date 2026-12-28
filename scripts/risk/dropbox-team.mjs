import { assert, check, env, main, saveFixture, work } from './common.mjs'
await main(async (e) => {
  await e.connect('dropbox', 'dropbox', { client_id: env('EASYTRANSFER_DROPBOX_APP_KEY'), client_secret: env('EASYTRANSFER_DROPBOX_APP_SECRET') })
  const own = await e.list('dropbox:')
  const team = await e.list('dropbox:/')
  saveFixture('dropbox/member-root.json', own)
  saveFixture('dropbox/team-root.json', team)
  console.log(`Member folder: ${own.length} items. Team root: ${team.length} items.`)
  await check('team root shows more than the member folder', () =>
    assert(team.some((t) => t.IsDir && !own.some((o) => o.Name === t.Name)), 'no extra folders found'))
  await check('a team file downloads with a matching checksum', async () => {
    for (const folder of team.filter((t) => t.IsDir)) {
      const file = (await e.list('dropbox:/', folder.Path, ['dropbox'])).find((f) => !f.IsDir && f.Size > 0 && f.Size < 5e7)
      if (!file) continue
      saveFixture('dropbox/list.json', [file])
      await e.call('operations/copyfile', { srcFs: 'dropbox:/', srcRemote: file.Path, dstFs: work, dstRemote: 'dropbox.bin' })
      const { hash } = await e.call('operations/hashsumfile', { fs: work, remote: 'dropbox.bin', hashType: 'dropbox' })
      return assert(hash === file.Hashes.dropbox, 'different checksum')
    }
    throw new Error('no file under 50 MB found directly inside a top-level folder')
  })
})
