// On a Windows runner only: installs an older build and lets it update itself when it closes.
//   node scripts/update-test.mjs <newer build folder>   the build as it is, to a newer one from a local server
//   node scripts/update-test.mjs --public <old build folder>   an older build, to the public release on GitHub
// The first also checks that a paused copy holds the update, that the profile survives it, and that a copy installed
// for all users only offers the download.
import { chromium } from '@playwright/test'
import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

if (!process.env.CI) throw new Error('This installs the app, so it only runs in CI')
const published = process.argv[2] === '--public'
const folderGiven = resolve(process.argv[published ? 3 : 2])
const versionIn = (text) => /^version: *(\S+)/m.exec(text)[1]
const oldFolder = published ? folderGiven : resolve('dist')
const version = versionIn(readFileSync(join(oldFolder, 'latest.yml'), 'utf8'))
const next = published
  ? versionIn(await (await fetch('https://github.com/XrxcGH/OverEasy/releases/latest/download/latest.yml')).text())
  : versionIn(readFileSync(join(folderGiven, 'latest.yml'), 'utf8'))
const setup = join(oldFolder, `OverEasy-${version}-setup.exe`)

/** The computer IDs sent with requests. The privacy page says there are none. */
const ids = new Set()
const server = createServer((request, response) => {
  ids.add(request.headers['x-user-staging-id'] ?? 'none')
  const file = join(folderGiven, basename(decodeURIComponent(new URL(request.url, 'http://local').pathname)))
  console.log(`${request.method} ${request.url}`)
  if (!existsSync(file)) { response.writeHead(404).end(); return }
  response.writeHead(200, { 'content-length': statSync(file).size })
  createReadStream(file).pipe(response)
})

const root = mkdtempSync(join(tmpdir(), 'overeasy-update-'))
const folder = join(root, 'app')
const profile = join(root, 'profile')
// /D has to come last.
execFileSync(setup, ['/S', `/D=${folder}`])
const binary = join(folder, 'OverEasy.exe')
if (existsSync(join(folder, 'resources', 'all-users'))) throw new Error('An install for one user is marked as for all users')

// The feed that real installs use. Check it before pointing this one somewhere else.
const feed = join(folder, 'resources', 'app-update.yml')
const packaged = readFileSync(feed, 'utf8')
for (const line of ['provider: github', 'owner: XrxcGH', 'repo: OverEasy']) {
  if (!packaged.split(/\r?\n/).includes(line)) throw new Error(`app-update.yml does not say "${line}":\n${packaged}`)
}
if (!published) {
  await new Promise((done) => server.listen(8765, '127.0.0.1', done))
  writeFileSync(feed, 'provider: generic\nurl: http://127.0.0.1:8765/\nupdaterCacheDirName: overeasy-update-test\n')
}

const installed = (program = binary) => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${program}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).trim()
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const until = async (what, ms, check) => {
  for (const deadline = Date.now() + ms; ;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`)
    await sleep(500)
  }
}
if (!installed().startsWith(version)) throw new Error(`Installed ${installed()}, not ${version}`)

/** Opens an installed app with a profile, does the work on its Settings screen or elsewhere, and closes it. */
async function session(program, data, work) {
  const child = spawn(program, [`--user-data-dir=${data}`, '--remote-debugging-port=0'], { env: { ...process.env, OVEREASY_BACKGROUND: '1' }, stdio: 'inherit' })
  const closed = new Promise((done) => { child.once('exit', done) })
  const portFile = join(data, 'DevToolsActivePort')
  rmSync(portFile, { force: true })
  try {
    const port = await until('the app never started', 40_000, () => existsSync(portFile) && readFileSync(portFile, 'utf8').split('\n')[0])
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    const page = await until('no window', 20_000, () => browser.contexts()[0]?.pages()[0])
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await work(page)
    // Closes the window as its close button does. A script's window.close() can skip the app's own close handler.
    execFileSync('taskkill', ['/PID', String(child.pid)])
    await Promise.race([closed, new Promise((_, fail) => { setTimeout(() => { fail(new Error('The app did not close')) }, 30_000).unref() })])
  } finally { child.kill() }
}
const database = (work) => {
  const db = new DatabaseSync(join(profile, 'transfers.sqlite'))
  try { work(db) } finally { db.close() }
}
const automatic = (page) => page.getByRole('checkbox', { name: 'Update automatically' })
const download = async (page) => {
  await page.getByRole('button', { name: 'Check for updates' }).click()
  // With automatic updates off, the download has to be asked for.
  if (!(await automatic(page).isChecked())) await page.getByRole('button', { name: 'Download update' }).click({ timeout: 120_000 })
  await page.getByText(`Version ${next} is ready`).waitFor({ timeout: 300_000 })
}
const updated = async () => {
  await until(`version ${next} was never installed`, 300_000, () => { try { return installed().startsWith(next) } catch { return false } })
  console.log(`Version ${version} updated itself to ${next} when it closed`)
}

try {
  if (published) {
    await session(binary, profile, download)
    await updated()
  } else {
    // The first start makes the profile.
    await session(binary, profile, async (page) => {
      // The box changes only once the app has saved the choice, so uncheck() would give up too soon.
      await automatic(page).click()
      await until('the switch never turned off', 10_000, async () => !(await automatic(page).isChecked()))
    })
    const copy = {
      id: 't1', accountId: 'a1', accountLabel: 'Update test', selection: [], destRoot: join(root, 'dest'),
      formats: { office: true, pdf: true }, state: 'paused', pauseReason: 'user', createdAt: '2026-01-01T00:00:00.000Z'
    }
    database((db) => { db.prepare('INSERT INTO transfers (id, state, json) VALUES (?, ?, ?)').run(copy.id, copy.state, JSON.stringify(copy)) })
    await session(binary, profile, download)
    // An install takes well under this long.
    await sleep(60_000)
    if (!installed().startsWith(version)) throw new Error('An update installed over a paused copy')
    console.log('A paused copy held the update')
    database((db) => {
      db.prepare('UPDATE transfers SET state = ?, json = ? WHERE id = ?').run('canceled', JSON.stringify({ ...copy, state: 'canceled', pauseReason: null }), copy.id)
    })
    await session(binary, profile, download)
    await updated()
    await session(binary, profile, async (page) => {
      if (await automatic(page).isChecked()) throw new Error('The setting was lost in the update')
      await page.getByRole('button', { name: 'Past copies' }).click()
      await page.getByText('Update test').first().waitFor()
    })
    console.log('The setting and the past copy are still there')
    if ([...ids].join() !== 'none') throw new Error(`An ID was sent: ${[...ids].join()}`)
  }
  // The installer replaced the app. Make sure what it left still starts.
  execFileSync(process.execPath, ['scripts/smoke.mjs', binary], { stdio: 'inherit' })

  if (!published) {
    // For all users the installer picks Program Files. The runner is an administrator, so nothing asks.
    execFileSync(setup, ['/S', '/allusers'])
    const everyone = join(process.env.ProgramFiles, 'OverEasy')
    const shared = join(everyone, 'OverEasy.exe')
    if (!existsSync(join(everyone, 'resources', 'all-users'))) throw new Error('An install for all users is not marked')
    await session(shared, join(root, 'everyone'), async (page) => {
      await page.getByRole('checkbox', { name: 'Check for updates automatically' }).waitFor()
    })
    console.log('Installed for all users, the app leaves installing to the person')

    // Both kinds at once: the update of the copy for one user must replace that copy and leave the other alone.
    execFileSync(setup, ['/S', '/currentuser', `/D=${folder}`])
    if (!existsSync(shared) || !installed().startsWith(version)) throw new Error('Both kinds of install are not there')
    writeFileSync(feed, 'provider: generic\nurl: http://127.0.0.1:8765/\nupdaterCacheDirName: overeasy-update-test\n')
    await session(binary, profile, download)
    await updated()
    if (!existsSync(shared) || !installed(shared).startsWith(version)) throw new Error('The update touched the install for all users')
    console.log('With both installs, only the one for this user updated')
  }
} finally { server.close() }
process.exit()
