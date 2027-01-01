// On a Windows runner only: installs the app built as it is, lets it update itself from a local server to a newer
// build when it closes, and checks the new version is installed. Usage: node scripts/update-test.mjs <newer build folder>
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

if (!process.env.CI) throw new Error('This installs the app, so it only runs in CI')
const newer = resolve(process.argv[2])
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const next = /^version: *(\S+)/m.exec(readFileSync(join(newer, 'latest.yml'), 'utf8'))[1]
/** The computer IDs sent with requests. The privacy page says there are none. */
const ids = new Set()
const server = createServer((request, response) => {
  ids.add(request.headers['x-user-staging-id'] ?? 'none')
  const file = join(newer, basename(decodeURIComponent(new URL(request.url, 'http://local').pathname)))
  console.log(`${request.method} ${request.url}`)
  if (!existsSync(file)) { response.writeHead(404).end(); return }
  response.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(response)
})
await new Promise((done) => server.listen(8765, '127.0.0.1', done))

const root = mkdtempSync(join(tmpdir(), 'overeasy-update-'))
const folder = join(root, 'app')
const profile = join(root, 'profile')
// /D has to come last.
execFileSync(resolve(`dist/OverEasy-${version}-setup.exe`), ['/S', `/D=${folder}`])
const binary = join(folder, 'OverEasy.exe')
writeFileSync(join(folder, 'resources', 'app-update.yml'), 'provider: generic\nurl: http://127.0.0.1:8765/\nupdaterCacheDirName: overeasy-update-test\n')
const installed = () => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${binary}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim()
const until = async (what, ms, check) => {
  for (const deadline = Date.now() + ms; ;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`)
    await new Promise((done) => setTimeout(done, 500))
  }
}
if (!installed().startsWith(version)) throw new Error(`Installed ${installed()}, not ${version}`)

const child = spawn(binary, [`--user-data-dir=${profile}`, '--remote-debugging-port=0'], { env: { ...process.env, OVEREASY_BACKGROUND: '1' }, stdio: 'inherit' })
const closed = new Promise((done) => { child.once('exit', done) })
try {
  const portFile = join(profile, 'DevToolsActivePort')
  const port = await until('the app never started', 40_000, () => existsSync(portFile) && readFileSync(portFile, 'utf8').split('\n')[0])
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const page = await until('no window', 20_000, () => browser.contexts()[0]?.pages()[0])
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Check for updates' }).click()
  await page.getByText(`Version ${next} installs when you close`).waitFor({ timeout: 180_000 })
  await page.evaluate(() => { window.close() }).catch(() => {})
  await Promise.race([closed, new Promise((_, fail) => { setTimeout(() => { fail(new Error('The app did not close')) }, 30_000).unref() })])
  await until(`version ${next} was never installed`, 180_000, () => { try { return installed().startsWith(next) } catch { return false } })
  if ([...ids].join() !== 'none') throw new Error(`An ID was sent: ${[...ids].join()}`)
  console.log(`Version ${version} updated itself to ${next} when it closed`)
} finally {
  child.kill()
  server.close()
}
// The installer replaced the app. Make sure what it left still starts.
execFileSync(process.execPath, ['scripts/smoke.mjs', binary], { stdio: 'inherit' })
process.exit()
