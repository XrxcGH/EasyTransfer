import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

export interface Folders { source: string; dest: string; profile: string }

export function folders(): Folders {
  const root = mkdtempSync(join(tmpdir(), 'et-e2e-'))
  const made = { source: join(root, 'source'), dest: join(root, 'dest'), profile: join(root, 'profile') }
  for (const folder of Object.values(made)) mkdirSync(folder)
  return made
}
export function write(root: string, files: Record<string, string | Buffer>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    if (path.endsWith('/')) mkdirSync(join(root, path), { recursive: true }); else writeFileSync(join(root, path), content)
  }
}
/** Every path below a folder with its size, date, and checksum. Part-finished files are left out. */
export function snapshot(root: string): Record<string, string> {
  return Object.fromEntries(readdirSync(root, { recursive: true, withFileTypes: true }).filter((d) => !d.name.startsWith('.easytransfer-')).map((d) => {
    const path = join(d.parentPath, d.name)
    const about = d.isDirectory() ? 'folder' : `${statSync(path).size} ${statSync(path).mtimeMs} ${createHash('md5').update(readFileSync(path)).digest('hex')}`
    return [relative(root, path).replaceAll('\\', '/'), about]
  }).sort(([a], [b]) => (a! < b! ? -1 : 1)))
}
/** The apps still open, by the id of the app itself. Playwright's own handle can be a launcher in front of it. */
const running = new Map<ElectronApplication, number>()

/** Ends the app at once, as a crash or a power cut would. */
export async function crash(app: ElectronApplication): Promise<void> {
  const closed = app.waitForEvent('close')
  process.kill(running.get(app)!, 'SIGKILL')
  await closed
}

test.afterEach(() => {
  for (const pid of running.values()) {
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      else process.kill(pid, 'SIGKILL')
    } catch { /* already gone */ }
  }
  running.clear()
})

export async function launch(f: Folders): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    args: ['.', `--user-data-dir=${f.profile}`], env: { ...process.env as Record<string, string>, EASYTRANSFER_BACKGROUND: '1', EASYTRANSFER_TEST_SOURCE: f.source, EASYTRANSFER_TEST_DEST: f.dest }
  })
  running.set(app, await app.evaluate(() => process.pid))
  app.on('close', () => { running.delete(app) })
  return { app, page: await app.firstWindow() }
}
/** Ticks the given items, or everything, and gets to the review screen. */
export async function review(page: Page, items = ['My Drive']): Promise<void> {
  if (!items.includes('My Drive')) await page.getByRole('button', { name: 'Open My Drive' }).click()
  for (const item of items) await page.getByRole('checkbox', { name: `Choose ${item}`, exact: true }).check()
  await page.getByRole('button', { name: 'Choose folder' }).click()
  await page.getByRole('button', { name: 'Review copy' }).click()
  await page.getByRole('heading', { name: 'Review the copy' }).waitFor()
}
