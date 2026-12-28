import { assert, check, google, main, saveFixture, testFolder } from './common.mjs'
await main(async (e) => {
  await e.connect('drive', 'drive', google('drive.readonly'))
  const folder = await testFolder(e, 'drive:')
  const items = await e.list(`drive,show_all_gdocs=true,root_folder_id=${folder.ID}:`)
  const same = (dir) => items.filter((i) => i.IsDir === dir && i.Name.startsWith('Twin'))
  await check('both same-named files are listed', () => assert(new Set(same(false).map((i) => i.ID)).size >= 2, `found ${same(false).length}`))
  await check('both same-named folders are listed', () => assert(new Set(same(true).map((i) => i.ID)).size >= 2, `found ${same(true).length}`))
  await check('each same-named folder lists its own contents', async () => {
    const lists = await Promise.all(same(true).map((f) => e.list(`drive,show_all_gdocs=true,root_folder_id=${f.ID}:`)))
    assert(lists.length >= 2 && lists[0][0]?.ID !== lists[1][0]?.ID, 'the contents look the same')
  })
  await check('Shared with me can be listed', async () => {
    const shared = await e.list('drive,show_all_gdocs=true,shared_with_me=true:')
    saveFixture('drive/shared.json', shared.slice(0, 5))
    return `${shared.length} items`
  })
  await check('shared drives can be listed', async () => {
    const { result } = await e.call('backend/command', { command: 'drives', fs: 'drive:' })
    if (result?.[0]) await e.list(`drive,team_drive=${result[0].id},root_folder_id=:`)
    return `${result?.length ?? 0} shared drives`
  })
})
