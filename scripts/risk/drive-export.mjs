import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { assert, check, google, main, saveFixture, testFolder, work } from './common.mjs'
await main(async (e) => {
  await e.connect('drive', 'drive', google('drive.readonly'))
  const folder = await testFolder(e, 'drive:')
  const all = await e.list(`drive,show_all_gdocs=true,root_folder_id=${folder.ID}:`, '', ['md5'])
  saveFixture('drive/list.json', all)
  for (const f of all) console.log(`  ${f.MimeType}  size ${f.Size}`)
  await check('Google files report their Google type', () =>
    assert(all.some((f) => f.MimeType === 'application/vnd.google-apps.document'), 'no Google Doc type seen'))
  const doc = all.find((f) => f.Name === 'Small Doc')
  for (const [ext, start] of [['docx', 'PK'], ['pdf', '%PDF-']]) {
    await check(`Small Doc exports as ${ext} to an exact name`, async () => {
      assert(doc, 'no Google Doc named "Small Doc"')
      const out = join(work, `exact name.${ext}.part`)
      rmSync(out, { force: true })
      await e.call('backend/command', { command: 'copyid', fs: `drive,export_formats=${ext}:`, arg: [doc.ID, out] })
      assert(existsSync(out), 'file is not at the exact path')
      assert(readFileSync(out).subarray(0, start.length).toString() === start, 'unexpected contents')
    })
  }
  const large = all.find((f) => f.Name === 'Large Doc')
  if (large) {
    try {
      await e.call('backend/command', { command: 'copyid', fs: 'drive,export_formats=docx:', arg: [large.ID, join(work, 'large.docx')] })
      console.log('NOTE  Large Doc exported without an error')
    } catch (err) { console.log(`NOTE  Large Doc error text: ${err.message}`) }
  }
})
