import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { HistoryRow, Method } from '../../src/shared/ipc'
import type { ItemState, PauseReason, PlannedItem, Progress, ReportSummary } from '../../src/shared/types'
import { item } from '../helpers/items'
import { folders, launch, write } from './app'

/** Answers given in place of the app's own, so that every state can be shown. "never" keeps the window waiting. */
type Answers = Partial<Record<Method, { value: unknown } | { problem: string } | 'never'>>
async function answer(app: ElectronApplication, answers: Answers): Promise<void> {
  await app.evaluate(({ ipcMain }, next) => {
    type Handler = (event: unknown, method: string, args: unknown) => unknown
    const shared = globalThis as unknown as { own?: Handler; answers: Record<string, unknown> }
    shared.answers = next
    if (shared.own) return
    shared.own = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('api')!
    ipcMain.removeHandler('api')
    ipcMain.handle('api', (event, method: string, args) => {
      const given = shared.answers[method] as { value: unknown } | { problem: string } | 'never' | undefined
      if (given === undefined) return shared.own!(event, method, args)
      if (given === 'never') return new Promise(() => {})
      return 'problem' in given ? { ok: false, message: given.problem, details: 'raw reason: 0x80070005' } : { ok: true, value: given.value }
    })
  }, answers as Record<string, unknown>)
}

/** What a person couldn't read or use on the screen as it is now. */
const faults = (page: Page): Promise<string[]> => page.evaluate(() => {
  type Color = [number, number, number, number]
  const parse = (text: string): Color => {
    const parts = text.match(/[\d.]+/g)!.map(Number)
    return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1]
  }
  const over = (top: Color, under: Color): Color => [0, 1, 2].map((i) => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as Color
  const light = (c: Color): number => {
    const [r, g, b] = c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const found: string[] = []
  const lines: { e: HTMLElement; name: string; box: DOMRect }[] = []
  const hides = (s: string): boolean => s === 'hidden' || s === 'clip'
  for (const e of document.querySelectorAll<HTMLElement>('body *')) {
    const box = e.getBoundingClientRect()
    if (!e.checkVisibility() || box.width === 0 || e.closest('.unseen')) continue
    const style = getComputedStyle(e)
    const field = e.matches('input[type=text], input[type=number], input[type=date], select')
    const text = field ? (e as HTMLInputElement).value || (e as HTMLInputElement).placeholder : [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim()
    const name = `${e.tagName.toLowerCase()}.${e.className} "${(text || e.textContent).slice(0, 40)}"`
    if (e.tagName === 'BUTTON' && (box.width < 24 || box.height < 23.9)) found.push(`small button ${Math.round(box.width)} x ${Math.round(box.height)}: ${name}`)
    if (box.left < -0.5 || box.right > innerWidth + 0.5) found.push(`past the edge: ${name}`)
    // Long names end in an ellipsis on purpose.
    if (style.textOverflow !== 'ellipsis' && e.scrollWidth > e.clientWidth + 1 && (hides(style.overflowX) || e.matches('.page, .panel, .tree'))) found.push(`cut across: ${name}`)
    if (hides(style.overflowY) && e.scrollHeight > e.clientHeight + 1 && !e.matches('.block, .block *')) found.push(`cut below: ${name}`)
    if (!text || e.tagName === 'OPTION') continue
    if (!field) {
      const range = document.createRange()
      for (const node of e.childNodes) {
        if (node.nodeType !== 3 || !node.textContent!.trim()) continue
        range.selectNodeContents(node)
        // Without the edges of each line, because the space around letters may touch.
        for (const b of range.getClientRects()) lines.push({ e, name, box: new DOMRect(b.x + 1, b.y + b.height * 0.1, (hides(style.overflowX) ? Math.min(b.width, box.right - b.x) : b.width) - 2, b.height * 0.8) })
      }
    }
    const layers: Color[] = []
    let faded = 1
    for (let at: HTMLElement | null = e; at; at = at.parentElement) {
      const s = getComputedStyle(at)
      faded *= Number(s.opacity)
      layers.push(parse(s.backgroundColor))
    }
    const under = layers.reduceRight((below, top) => over(top, below), [255, 255, 255, 1] as Color)
    const ink = parse(field && !(e as HTMLInputElement).value ? getComputedStyle(e, '::placeholder').color : style.color)
    const [a, b] = [light(over([ink[0], ink[1], ink[2], ink[3] * faded], under)), light(under)]
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    if (ratio < 4.5) found.push(`contrast ${ratio.toFixed(2)}: ${name}`)
  }
  for (const [n, a] of lines.entries()) {
    for (const b of lines.slice(n + 1)) {
      // What is scrolled out of the page passes behind the bars around it.
      if (a.e === b.e || a.e.closest('.page') !== b.e.closest('.page')) continue
      if (a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom) found.push(`on top of each other: ${a.name} and ${b.name}`)
    }
  }
  return [...new Set(found)]
})

const counts = (over: Partial<Record<ItemState, number>>): Record<ItemState, number> => ({ pending: 0, copying: 0, copied: 0, skipped: 0, unsupported: 0, failed: 0, ...over })
const LONG = 'A very long folder name that keeps going so that the row has to cut it somewhere near the end'
const row = (over: Partial<HistoryRow>): HistoryRow => ({
  id: 'x', accountId: 'a', accountLabel: 'Community drive', destRoot: `D:\\Backups\\${LONG}\\Community drive 2026-12-28`, createdAt: '2026-12-27T10:00:00.000Z',
  state: 'running', pauseReason: null, counts: counts({ copied: 115, pending: 187 }), ...over
})
const running = (over: Partial<Progress> = {}): Progress => ({
  transferId: 'x', state: 'running', pauseReason: null, counts: counts({ copied: 112, failed: 3, pending: 187 }), bytesDone: 1.4e9, bytesKnown: 3.7e9, bytesPerSecond: 2e6,
  current: Array.from({ length: 4 }, (_, n) => `My Drive/${LONG}/Trip photos/IMG_${n}.jpg`), ...over
})
const PAUSES: PauseReason[] = ['user', 'signIn', 'diskFull', 'dailyLimit', 'offline', 'destinationMissing', 'engineStopped']

/** Goes through every screen, and returns what is wrong with each. */
async function tour(mode: 'Dark' | 'Light', width: number, height: number): Promise<string[]> {
  const f = folders()
  write(f.source, {
    ...Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`Trip photos ${n}/IMG_${n}.jpg`, Buffer.alloc(40_000 * (n + 1), n)])),
    'Trip photos 0/copy.jpg': Buffer.alloc(80_000, 1), [`${LONG}/${LONG}.txt`]: 'x', 'Café ñ 文書.txt': 'x', 'Notes.gdoc.docx': 'x', 'Survey.form': 'x', 'cache.tmp': 'x'
  })
  const { app, page } = await launch(f)
  const all: string[] = []
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows()[0]!.setSize(w!, h!) }, [width, height])
  await page.waitForFunction((w) => Math.abs(window.innerWidth - w) < 20, width)
  const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const look = async (name: string): Promise<void> => {
    await page.mouse.move(0, 0)
    await page.evaluate(async () => { await document.fonts.ready; await Promise.allSettled(document.getAnimations().map((a) => a.finished)) }) // colors stop changing
    if (process.env.SHOTS) {
      const folder = join(process.env.SHOTS, `${mode}-${width}`)
      mkdirSync(folder, { recursive: true })
      await page.screenshot({ path: join(folder, `${name}.png`) })
    }
    all.push(...(await faults(page)).map((fault) => `${mode} ${width}, ${name}: ${fault}`))
  }
  /** Starts the window again with these answers. An unfinished copy opens by itself. */
  const reopen = async (answers: Answers): Promise<void> => {
    await answer(app, answers)
    await page.reload()
    await page.getByRole('heading', { level: 1 }).waitFor()
  }

  await press('Settings')
  await page.getByRole('radio', { name: mode }).check()
  await page.getByRole('heading', { name: 'Accounts' }).waitFor()
  await look('settings')
  await page.getByText('Made by Eric Dean').scrollIntoViewIfNeeded()
  await look('about')
  for (const name of ['License', 'Third-party notices', 'Privacy']) { await press(name); await look(name); await press('Back') }

  await press('New copy')
  await press('Open My Drive')
  await page.getByRole('treeitem', { name: 'Notes' }).waitFor()
  await look('choose')
  await answer(app, { 'scan.start': 'never' })
  await press('Scan whole account')
  await look('scanning')
  await press('Cancel')
  await reopen({ 'scan.start': { problem: 'There is no internet connection. Try again when it returns.' } })
  await press('Scan whole account')
  await page.getByRole('alert').waitFor()
  await page.getByText('Details').click()
  await look('scan problem')
  await answer(app, {})
  await press('Scan whole account')
  await page.getByText(/^18 files, /).waitFor()
  for (const tab of ['Folders', 'Files', 'Types', 'Duplicates', 'Map']) {
    await page.getByRole('tab', { name: tab }).click()
    await page.locator('.panel [role=treeitem], .panel li, .panel .block').filter({ visible: true }).first().waitFor()
    await look(`scan ${tab}`)
  }
  await page.getByRole('tab', { name: 'Types' }).click()
  await press('Leave out .tmp')
  await page.getByRole('tab', { name: 'Folders' }).click()
  await page.getByRole('checkbox', { name: 'Choose My Drive' }).check()
  await press('Choose folder')
  await page.getByText(/left out|in \d+ files/).first().waitFor()
  await look('chosen')
  await press('Review copy')
  await page.getByRole('heading', { name: 'Review the copy' }).waitFor()
  await press('See every item')
  await look('review')

  const copying = async (progress: Progress, name: string): Promise<void> => {
    const { state, pauseReason, counts: c } = progress
    await reopen({ 'transfers.current': { value: progress }, 'transfers.history': { value: [row({ state, pauseReason, counts: c })] } })
    await page.getByRole('progressbar').waitFor()
    await look(name)
  }
  await copying(running({ bytesDone: 0 }), 'copying 0')
  await copying(running({ bytesDone: 74e6 }), 'copying 2')
  await copying(running({ bytesDone: 3.626e9 }), 'copying 98')
  await copying(running({ bytesDone: 3.7e9, counts: counts({ copied: 302 }) }), 'copying 100')
  await copying(running({ bytesDone: 3.7e9 }), 'copying unsized left')
  await copying(running({ bytesDone: 0, bytesKnown: 0 }), 'copying unsized')
  await copying(running(), 'copying')
  await press('Cancel copy')
  const inView = async (name: string): Promise<void> => {
    const shown = await page.getByRole('button', { name, exact: true }).evaluate((button) => button.getBoundingClientRect().bottom <= button.closest('.page')!.getBoundingClientRect().bottom)
    if (!shown) all.push(`${mode} ${width}, ${await page.locator('.notice').last().innerText()}: "${name}" is out of view`)
  }
  await inView('Stop and keep finished files')
  await inView('Keep copying')
  await look('copying, stop')
  for (const pauseReason of PAUSES) {
    await copying(running({ state: 'paused', pauseReason, bytesPerSecond: 0, current: [] }), `paused ${pauseReason}`)
    await inView(pauseReason === 'signIn' ? 'Sign in again' : pauseReason === 'offline' ? 'Try now' : 'Resume')
  }

  const failed = item('bad', { sourcePath: `My Drive/${LONG}/${'x'.repeat(120)}.txt`, state: 'failed', notes: ["Another program is using it. Close it, then choose Retry failed."], details: ['raw reason: 0x80070020'] })
  const survey: PlannedItem = { ...item('form', { sourcePath: 'My Drive/Survey', state: 'unsupported', notes: ["This type of file can't be saved outside its own service."] }) }
  survey.entry = { ...survey.entry, webUrl: 'https://drive.google.com/open?id=test' }
  const done = counts({ copied: 290, skipped: 8, failed: 1, unsupported: 1, pending: 2 })
  const summary: ReportSummary = { counts: done, converted: 4, renamed: 2, bytes: 3.7e9, leftOut: 3, checks: { verified: 250, sizeMatched: 36, exported: 4 } }
  await reopen({
    'transfers.current': { value: null }, 'transfers.history': { value: [row({ state: 'finished', counts: done }), row({ id: 'y', state: 'canceled' }), row({ id: 'z', state: 'finished', counts: counts({ copied: 1 }) })] },
    'transfers.report': { value: summary }, 'transfers.items': { value: [failed, survey] }, 'transfers.copyAgain': 'never'
  })
  await press('Past copies')
  await page.getByRole('button', { name: 'Copy again' }).first().waitFor()
  await look('past copies')
  await page.getByRole('button', { name: 'Copy again' }).first().click()
  await page.getByRole('status').waitFor()
  await look('past copies, scanning')
  await reopen({
    'transfers.current': { value: running({ state: 'finished', counts: done }) }, 'transfers.history': { value: [row({ state: 'finished', counts: done })] },
    'transfers.report': { value: summary }, 'transfers.items': { value: [failed, survey] }, 'transfers.copyAgain': { problem: "The destination isn't available. Reconnect the drive, then try again." }
  })
  await press('Past copies')
  await page.locator('.rows button').first().click()
  await page.getByRole('heading', { name: /Finished with/ }).waitFor()
  await press('Copy again')
  await page.getByRole('alert').waitFor()
  await look('report')
  for (const details of await page.getByText('Details', { exact: true }).all()) await details.click()
  await look('report, details')

  const accounts = [{ id: 'a', service: 'drive', label: 'Community drive', status: 'needsSignIn' }, { id: 'b', service: 'dropbox', label: LONG.slice(0, 60), status: 'ok' }]
  const known = { 'transfers.history': { value: [] }, 'accounts.list': { value: accounts }, 'accounts.paused': { value: 2 } } satisfies Answers
  await reopen({ ...known, 'accounts.connect': 'never', 'browse.roots': { problem: 'Sign in to this account again.' } })
  await page.getByRole('alert').first().waitFor()
  await look('choose, problem')
  await press('Accounts')
  await page.getByRole('button', { name: 'Remove Community drive' }).waitFor()
  await look('accounts')
  await page.getByRole('button', { name: /^Remove A very/ }).click()
  await page.getByRole('button', { name: 'Keep' }).waitFor()
  await look('accounts, removing')
  await press('Connect Google Drive')
  await page.getByRole('button', { name: 'Cancel sign-in' }).waitFor()
  await look('accounts, signing in')
  await reopen({ ...known, 'accounts.connect': { problem: 'Your administrator has to allow OverEasy before you can connect this account.' } })
  await press('Accounts')
  await press('Connect Google Drive')
  await page.getByRole('alert').waitFor()
  await look('accounts, problem')
  await reopen({ ...known, 'accounts.list': { value: [] } })
  await look('no account')
  return all
}

test('every screen can be read and used, in Dark and Light, in a normal window and the smallest', async () => {
  test.setTimeout(240_000)
  const found = await Promise.all([tour('Dark', 1100, 760), tour('Dark', 820, 560), tour('Light', 1100, 760), tour('Light', 820, 560)])
  expect(found.flat()).toEqual([])
})

test('a Windows contrast theme still shows what is ticked, chosen, open, and done', async () => {
  const f = folders()
  write(f.source, { 'Trip/IMG_1.jpg': Buffer.alloc(40_000, 1) })
  const { app, page } = await launch(f)
  await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
  const style = (selector: string, name: 'appearance' | 'backgroundColor' | 'borderTopColor') =>
    page.locator(selector).first().evaluate((e, n) => getComputedStyle(e)[n], name)
  await page.getByRole('button', { name: 'Open My Drive' }).waitFor()
  // Windows draws its own ticks and dots, in the theme's colors.
  expect(await style('input[type=checkbox]', 'appearance')).toBe('auto')
  expect(await style('.arrow', 'borderTopColor')).toBe('rgba(0, 0, 0, 0)')
  expect(await style('.nav-item[aria-current]', 'backgroundColor')).not.toBe(await style('.nav-item:not([aria-current])', 'backgroundColor'))
  expect(await style('[role=tab][aria-selected=true]', 'backgroundColor')).not.toBe(await style('[role=tab][aria-selected=false]', 'backgroundColor'))
  await answer(app, { 'transfers.current': { value: running() }, 'transfers.history': { value: [row({})] } })
  await page.reload()
  await page.getByRole('progressbar').waitFor()
  expect(await style('.bar-fill', 'backgroundColor')).not.toBe(await style('.bar', 'backgroundColor'))
})
