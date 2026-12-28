import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('opens a locked-down window', async () => {
  const app = await electron.launch({ args: ['.', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'et-e2e-'))}`], env: { ...process.env as Record<string, string>, EASYTRANSFER_BACKGROUND: '1' } })
  const page = await app.firstWindow()
  await expect(page).toHaveTitle('EasyTransfer')
  expect(await page.evaluate(() => 'require' in window || 'process' in window)).toBe(false)
  expect(await app.evaluate(() => Boolean(process.getBuiltinModule('node:sqlite')))).toBe(true)
  // Tests never cover the screen or take the keyboard.
  const seen = await app.evaluate(({ BrowserWindow, screen }) => {
    const [window] = BrowserWindow.getAllWindows()
    const { x, width } = window!.getBounds()
    return window!.isFocused() || screen.getAllDisplays().some((d) => x + width > d.bounds.x && x < d.bounds.x + d.bounds.width)
  })
  expect(seen).toBe(false)
  await app.close()
})
