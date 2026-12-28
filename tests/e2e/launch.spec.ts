import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('opens a locked-down window', async () => {
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'et-e2e-'))}`] })
  const page = await app.firstWindow()
  await expect(page).toHaveTitle('EasyTransfer')
  expect(await page.evaluate(() => 'require' in window || 'process' in window)).toBe(false)
  expect(await app.evaluate(() => Boolean(process.getBuiltinModule('node:sqlite')))).toBe(true)
  await app.close()
})
