// Needs write access to a throwaway DESTINATION account. It creates one file there and changes nothing at the source.
import { assert, check, google, main, testFolder } from './common.mjs'
await main(async (e) => {
  await e.connect('drive', 'drive', google('drive.readonly'))
  await e.connect('drive-destination', 'drive', google('drive'))
  const folder = await testFolder(e, 'drive:')
  const doc = (await e.list(`drive,show_all_gdocs=true,root_folder_id=${folder.ID}:`)).find((f) => f.Name === 'Small Doc')
  await check('a shared Google Doc stays a Google Doc', async () => {
    assert(doc, 'no Google Doc named "Small Doc"')
    const name = `EasyTransfer native test ${Date.now()}`
    await e.call('backend/command', { command: 'copyid', fs: 'drive-destination,show_all_gdocs=true:', arg: [doc.ID, `drive-destination,show_all_gdocs=true:${name}`] })
    const made = (await e.list('drive-destination,show_all_gdocs=true:')).find((f) => f.Name === name)
    assert(made?.MimeType === 'application/vnd.google-apps.document', `arrived as ${made?.MimeType ?? 'nothing'}`)
  })
})
