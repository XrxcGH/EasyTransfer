// Starts the packaged app with a new, empty profile, checks that its window works, and checks that the copying engine
// stops with it. Usage: node scripts/smoke.mjs [path to the app]
import { chromium } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const binary = process.argv[2] ?? (process.platform === 'win32' ? 'dist/win-unpacked/EasyTransfer.exe' : 'dist/mac-universal/EasyTransfer.app/Contents/MacOS/EasyTransfer')
const profile = mkdtempSync(join(tmpdir(), 'easytransfer-smoke-'))
// Test mode must do nothing in a packaged app.
const env = { ...process.env, EASYTRANSFER_BACKGROUND: '1', EASYTRANSFER_TEST_SOURCE: profile, EASYTRANSFER_TEST_DEST: profile }
const child = spawn(binary, [`--user-data-dir=${profile}`, '--remote-debugging-port=0', '--use-mock-keychain'], { env, stdio: 'ignore' })
const closed = new Promise((done) => { child.once('exit', done) })
const deadline = Date.now() + 40_000
const until = async (what, check) => {
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`)
    await new Promise((done) => setTimeout(done, 200))
  }
}
try {
  const portFile = join(profile, 'DevToolsActivePort')
  const port = await until('the app never started', () => existsSync(portFile) && readFileSync(portFile, 'utf8').split('\n')[0])
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const page = await until('no window', () => browser.contexts()[0]?.pages()[0])
  await page.getByRole('button', { name: 'Accounts' }).click()
  await page.getByRole('heading', { name: 'Connect an account' }).waitFor()
  if (await page.getByText('Test account').count() > 0) throw new Error('Test mode works in a packaged app')
  if (!existsSync(join(profile, 'engine', 'rclone.conf'))) throw new Error('The copying engine never started')
  await page.evaluate(() => { window.close() }).catch(() => {})
  await Promise.race([closed, new Promise((_, fail) => { setTimeout(() => { fail(new Error('The app did not close')) }, 15_000) })])
  console.log(`${binary} starts, shows its window, and closes`)
} finally { child.kill() }
process.exit()
