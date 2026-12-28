// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../../src/renderer/App'
import { ApiError } from '../../src/renderer/api'
import { bytes } from '../../src/renderer/format'
import type { PlanResult } from '../../src/shared/ipc'
import { version } from '../../package.json'
import { entry } from '../helpers/items'
import { counts, fakeApi, planResult, progress, row, show } from './setup'

function withFiles() {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([])
  api.browse.roots.mockResolvedValue([entry({ name: 'My Drive', key: 'my-drive', kind: 'folder', size: null })] as never)
  return api
}
const nav = (name: string) => within(screen.getByRole('navigation')).getByRole('button', { name })
const box = () => screen.findByRole('checkbox', { name: 'Choose My Drive' })
type User = ReturnType<typeof show>['user']
async function choose(user: User): Promise<void> {
  await user.click(await box())
  await user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await screen.findByText('D:/Backups')
}
const paused = () => row({ state: 'paused', pauseReason: 'signIn', counts: counts({ pending: 4 }) })

test('ticks and the destination are still there after Back and after other screens', async () => {
  const { user } = show(<App api={withFiles()} />)
  await choose(user)
  await user.click(screen.getByRole('button', { name: 'Review copy' }))
  await user.click(await screen.findByRole('button', { name: 'Back' }))
  expect(await box()).toHaveProperty('checked', true)
  await user.click(nav('Settings'))
  expect(screen.queryByRole('checkbox', { name: 'Choose My Drive' })).toBeNull()
  await user.click(nav('New copy'))
  expect(await box()).toHaveProperty('checked', true)
  expect(screen.getByText('D:/Backups')).toBeTruthy()
})

test('starting a copy clears the choices for the next one', async () => {
  const api = withFiles()
  const { user } = show(<App api={api} />)
  await choose(user)
  await user.click(screen.getByRole('button', { name: 'Review copy' }))
  await user.click(await screen.findByRole('button', { name: 'Start copying' }))
  await user.click(nav('New copy'))
  expect(await box()).toHaveProperty('checked', false)
})

test('a scan that finishes while another screen is open waits to be reviewed', async () => {
  const api = withFiles()
  let finish: (plan: PlanResult) => void = () => {}
  api.plan.create.mockImplementation(() => new Promise((done) => { finish = done }))
  const { user } = show(<App api={api} />)
  await choose(user)
  await user.click(screen.getByRole('button', { name: 'Review copy' }))
  await user.click(nav('Settings'))
  await act(async () => { finish(planResult()) })
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Settings')
  await user.click(nav('Ready to review'))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Review the copy')
})

test('settings lists the accounts and leads to changing them', async () => {
  const { user } = show(<App api={withFiles()} />)
  await box()
  await user.click(nav('Settings'))
  expect(await screen.findByText('Team files', { selector: 'li' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Change accounts' }))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Accounts')
})

test('settings shows an account whose sign-in finishes while it is open, and one that needs a new sign-in', async () => {
  const api = withFiles()
  api.accounts.list.mockResolvedValue([])
  let finish = (): void => {}
  api.accounts.connect.mockImplementation(() => new Promise<void>((done) => { finish = done }))
  const { user } = show(<App api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Connect an account' }))
  await user.click(await screen.findByRole('button', { name: 'Connect Google Drive' }))
  await user.click(nav('Settings'))
  await screen.findByText('No account is connected yet.')
  api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'drive', label: 'Team files', status: 'needsSignIn' }] as never)
  await act(async () => { finish() })
  expect(await screen.findByText('Team files (sign in again)', { selector: 'li' })).toBeTruthy()
})

test('settings offers one look in dark or light, and remembers the choice', async () => {
  const api = withFiles()
  const { user } = show(<App api={api} />)
  await box()
  await user.click(nav('Settings'))
  expect((await screen.findAllByRole('radio')).map((r) => r.parentElement!.textContent.trim())).toEqual(['Dark', 'Light'])
  await user.click(screen.getByRole('radio', { name: 'Light' }))
  expect([document.documentElement.dataset.theme, localStorage.getItem('filefall.mode')]).toEqual(['light', 'light'])
  expect(api.setMode).toHaveBeenLastCalledWith('light')
  localStorage.clear()
})

async function about() {
  const api = withFiles()
  const { user } = show(<App api={api} />)
  await box()
  await user.click(nav('Settings'))
  const card = (await screen.findByRole('heading', { name: 'About Filefall' })).closest('section')!
  return { api, user, card }
}
const heading = () => screen.getByRole('heading', { level: 1 })

test('about shows the app, its links, and who made it, in that order', async () => {
  const { api, user, card } = await about()
  expect(card.querySelector('.about')!.firstElementChild!.tagName).toBe('IMG')
  const parts = ['Filefall', `Version ${version}`, 'Copies files and folders from your online drives to your computer.', 'License', 'Third-party notices', 'Source', 'Privacy', 'Made by Eric Dean']
  const places = parts.map((text) => within(card).getByText(text))
  for (const [n, place] of places.slice(1).entries()) expect(places[n]!.compareDocumentPosition(place) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual(['License', 'Third-party notices', 'Source', 'Privacy'])
  await user.click(within(card).getByRole('button', { name: 'Source' }))
  expect(api.openLink).toHaveBeenCalledWith('https://github.com/XrxcGH/Filefall')
})

test('privacy shows the approved words, and Back returns to the button that opened it', async () => {
  const { user } = await about()
  await user.click(screen.getByRole('button', { name: 'Privacy' }))
  expect(heading().textContent).toBe('Privacy')
  expect(document.activeElement).toBe(heading())
  expect(screen.getByText('Filefall has no server and no tracking. Files go straight from your online drive to your computer. You sign in on the service\'s own page, so Filefall never sees your password. Your sign-ins are kept in an encrypted file on this computer. Another program running under your computer account could still ask for the key to it. Your past copies, including file names, are also saved on this computer. Filefall never changes your online files. Dropbox\'s sign-in also allows editing, but Filefall never uses it.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Back' }))
  expect(heading().textContent).toBe('Settings')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Privacy' }))
})

test('the license and the notices open in the app, and choosing Settings closes them', async () => {
  const { user } = await about()
  await user.click(screen.getByRole('button', { name: 'License' }))
  expect(screen.getByText(/Apache License\s+Version 2.0, January 2004/)).toBeTruthy()
  await user.click(nav('Settings'))
  expect(heading().textContent).toBe('Settings')
  await user.click(screen.getByRole('button', { name: 'Third-party notices' }))
  const text = document.querySelector('.text')!.textContent
  for (const part of ['rclone 1.76.1', 'React 19', 'LICENSES.chromium.html', 'Hanken Grotesk Project Authors', 'SIL OPEN FONT LICENSE']) expect(text).toContain(part)
  expect(text).not.toContain('```')
})

test('settings offers to connect the first account', async () => {
  const api = withFiles()
  api.accounts.list.mockResolvedValue([])
  const { user } = show(<App api={api} />)
  await screen.findByRole('button', { name: 'Connect an account' })
  await user.click(nav('Settings'))
  expect(await screen.findByText('No account is connected yet.')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Connect an account' }))
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Accounts')
})

test('an account connected on the other screen shows up', async () => {
  const api = withFiles()
  api.accounts.list.mockResolvedValue([])
  const { user } = show(<App api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Connect an account' }))
  api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' }])
  await user.click(nav('New copy'))
  expect(await box()).toBeTruthy()
})

test('a sign-in can still be canceled after leaving Accounts', async () => {
  const api = withFiles()
  api.accounts.connect.mockImplementation(() => new Promise(() => {}))
  const { user } = show(<App api={api} />)
  await box()
  await user.click(nav('Accounts'))
  await user.click(await screen.findByRole('button', { name: 'Connect Google Drive' }))
  await user.click(nav('Past copies'))
  await user.click(nav('Accounts'))
  await user.click(screen.getByRole('button', { name: 'Cancel sign-in' }))
  expect(api.accounts.cancelConnect).toHaveBeenCalled()
})

test('a paused copy can be found after a restart, and its sign-in can be canceled', async () => {
  const api = withFiles()
  api.transfers.history.mockResolvedValue([paused()])
  api.accounts.reconnect.mockImplementation(() => new Promise(() => {}))
  const { user } = show(<App api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Sign in again' }))
  await user.click(await screen.findByRole('button', { name: 'Cancel sign-in' }))
  expect(api.accounts.cancelConnect).toHaveBeenCalledTimes(1)
  expect(screen.getByText('! Copy: paused')).toBeTruthy()
  await user.click(nav('Settings'))
  expect(api.accounts.cancelConnect).toHaveBeenCalledTimes(2) // nobody could finish or cancel it from another screen
  await user.click(nav('Paused copy'))
  expect(await screen.findByRole('heading', { name: 'Copy paused' })).toBeTruthy()
})

test('a paused copy is still offered after a different copy finishes', async () => {
  const api = withFiles()
  api.transfers.history.mockResolvedValue([paused()])
  show(<App api={api} />)
  await screen.findByRole('heading', { name: 'Copy paused' })
  act(() => { api.send(progress({ transferId: 't2' })) })
  expect(nav('Copying now')).toBeTruthy()
  act(() => { api.send(progress({ transferId: 't2', state: 'finished' })) })
  await waitFor(() => { expect(nav('Paused copy')).toBeTruthy() })
})

test('copying again shows how far the scan is, and can be canceled', async () => {
  const api = withFiles()
  api.transfers.history.mockResolvedValue([row()])
  api.transfers.copyAgain.mockImplementation(() => new Promise(() => {}))
  const { user } = show(<App api={api} />)
  await box()
  await user.click(nav('Past copies'))
  await user.click(await screen.findByRole('button', { name: 'Copy again' }))
  expect((await screen.findByRole('status')).textContent).toContain('0 items so far')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(api.plan.cancel).toHaveBeenCalled()
})

test('Google formats are offered only for Google accounts', async () => {
  const api = withFiles()
  api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'dropbox', label: 'Team files', status: 'ok' }])
  show(<App api={api} />)
  await box()
  expect(screen.queryByRole('group', { name: 'Save Google files as' })).toBeNull()
})

test('one byte is singular', () => { expect([bytes(1), bytes(2)]).toEqual(['1 byte', '2 bytes']) })

test('coming back before the accounts have loaded still opens the account', async () => {
  const api = withFiles()
  const accounts = await api.accounts.list()
  const answers: (() => void)[] = []
  api.accounts.list.mockImplementation(() => new Promise((done) => { answers.push(() => { done(accounts) }) }))
  const { user } = show(<App api={api} />)
  await waitFor(() => { expect(answers).toHaveLength(1) })
  await user.click(nav('Settings'))
  await user.click(nav('New copy'))
  await act(async () => { answers[0]!() })
  await box()
  await act(async () => { answers[1]!() })
  expect(await box()).toBeTruthy()
})

test('a scan that failed while another screen was open still says so', async () => {
  const api = withFiles()
  let fail: (e: Error) => void = () => {}
  api.plan.create.mockImplementation(() => new Promise((_done, no) => { fail = no }))
  const { user } = show(<App api={api} />)
  await choose(user)
  await user.click(screen.getByRole('button', { name: 'Review copy' }))
  await user.click(nav('Settings'))
  await act(async () => { fail(new ApiError('The service was too busy. Try again later.', 'raw')) })
  await user.click(nav('New copy'))
  expect(screen.getByRole('alert').textContent).toContain('too busy')
})

test('refreshing shows new files, and keeps the ticks that still exist', async () => {
  const api = withFiles()
  const file = (name: string) => entry({ name, key: name })
  api.browse.list.mockResolvedValue([file('keep.txt'), file('gone.txt')] as never)
  const { user } = show(<App api={api} />)
  await box()
  await user.click(screen.getByRole('button', { name: 'Open My Drive' }))
  await user.click(await screen.findByRole('checkbox', { name: 'Choose keep.txt' }))
  await user.click(screen.getByRole('checkbox', { name: 'Choose gone.txt' }))
  api.browse.list.mockResolvedValue([file('keep.txt'), file('new.txt')] as never)
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByRole('checkbox', { name: 'Choose new.txt' })).toHaveProperty('checked', false)
  expect(screen.queryByRole('checkbox', { name: 'Choose gone.txt' })).toBeNull()
  expect(screen.getByRole('checkbox', { name: 'Choose keep.txt' })).toHaveProperty('checked', true)
  await user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await user.click(await screen.findByRole('button', { name: 'Review copy' }))
  expect((api.plan.create.mock.calls as unknown as [{ selection: { entry: { name: string } }[] }][])[0]![0].selection.map((s) => s.entry.name)).toEqual(['keep.txt'])
})

test('a Copy again scan keeps its count and Cancel after leaving and returning', async () => {
  const api = withFiles()
  api.transfers.history.mockResolvedValue([row()])
  api.transfers.copyAgain.mockImplementation(() => new Promise(() => {}))
  let report: (n: number) => void = () => {}
  api.plan.onFound.mockImplementation(((callback: (n: number) => void) => { const before = report; report = (n) => { before(n); callback(n) }; return () => {} }) as never)
  const { user } = show(<App api={api} />)
  await box()
  await user.click(nav('Past copies'))
  await user.click(await screen.findByRole('button', { name: 'Copy again' }))
  act(() => { report(12) })
  await user.click(nav('Settings'))
  await user.click(nav('Past copies'))
  expect((await screen.findByRole('status')).textContent).toContain('12 items so far')
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
})

const dir = (name: string) => entry({ name, key: name, kind: 'folder', size: null })
function twoAccounts() {
  const api = withFiles()
  api.accounts.list.mockResolvedValue([
    { id: 'a1', service: 'drive', label: 'First', status: 'ok' }, { id: 'a2', service: 'drive', label: 'Second', status: 'ok' }
  ])
  return api
}

test.each(['the first look', 'a refresh'])('files from %s that arrive late never show under another account', async (what) => {
  const api = twoAccounts()
  let answer: () => void = () => {}
  const late = (name: string) => new Promise((done) => { answer = () => { done([dir(name)]) } })
  const slow = { roots: what === 'the first look' }
  api.browse.roots.mockImplementation(((id: string) => (id === 'a2' ? Promise.resolve([dir('Second files')]) : slow.roots ? late('First files') : Promise.resolve([dir('First files')]))) as never)
  const { user } = show(<App api={api} />)
  const menu = await screen.findByRole('combobox', { name: 'Account' })
  if (what !== 'the first look') {
    await screen.findByText('First files')
    slow.roots = true
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
  }
  await user.selectOptions(menu, 'a2')
  await user.click(await screen.findByRole('checkbox', { name: 'Choose Second files' }))
  await act(async () => { answer() })
  expect(screen.getByRole('checkbox', { name: 'Choose Second files' })).toHaveProperty('checked', true)
  expect(screen.queryByText('First files')).toBeNull()
})

test('a folder that opens late never shows its files under another account', async () => {
  const api = twoAccounts() // both have a folder called My Drive with the same key
  let answer: () => void = () => {}
  api.browse.list.mockImplementation(((id: string) => (id === 'a1' ? new Promise((done) => { answer = () => { done([dir('First files')]) } }) : Promise.resolve([dir('Second files')]))) as never)
  const { user } = show(<App api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Open My Drive' }))
  await user.selectOptions(screen.getByRole('combobox', { name: 'Account' }), 'a2')
  await box()
  await act(async () => { answer() })
  await user.click(screen.getByRole('button', { name: 'Open My Drive' }))
  expect(await screen.findByText('Second files')).toBeTruthy()
  expect(screen.queryByText('First files')).toBeNull()
})

test('after a refresh, no folder looks open but empty', async () => {
  const api = withFiles()
  api.browse.list.mockImplementation((async (_id: string, f: { key: string }) => (f.key === 'my-drive' ? [dir('A')] : f.key === 'A' ? [dir('B')] : [entry({ name: 'deep.txt' })])) as never)
  const { user } = show(<App api={api} />)
  await box()
  for (const name of ['My Drive', 'A', 'B']) await user.click(await screen.findByRole('button', { name: `Open ${name}` }))
  await screen.findByText('deep.txt')
  await user.click(screen.getByRole('button', { name: 'Close A' }))
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await user.click(await screen.findByRole('button', { name: 'Open A' }))
  await user.click(await screen.findByRole('button', { name: 'Open B' }))
  expect(await screen.findByText('deep.txt')).toBeTruthy()
})

test('a refresh measures folders again', async () => {
  const api = withFiles()
  api.browse.list.mockResolvedValue([dir('Photos')] as never)
  api.browse.size.mockResolvedValue(1000 as never)
  const { user } = show(<App api={api} />)
  await box()
  await user.click(screen.getByRole('button', { name: 'Open My Drive' }))
  await screen.findByText('1 KB')
  api.browse.size.mockResolvedValue(5000 as never)
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('5 KB')).toBeTruthy()
})

test('a refresh that fails still finishes measuring the folders already shown', async () => {
  const api = withFiles()
  api.browse.list.mockResolvedValue(['A', 'B', 'C', 'D'].map(dir) as never)
  const answers: (() => void)[] = []
  api.browse.size.mockImplementation((() => new Promise((done) => { answers.push(() => { done(1000) }) })) as never)
  const { user } = show(<App api={api} />)
  await box()
  await user.click(screen.getByRole('button', { name: 'Open My Drive' }))
  await screen.findByText('D')
  api.browse.roots.mockRejectedValueOnce(new ApiError('There is no internet connection. Try again when it returns.', '') as never)
  await user.click(screen.getByRole('button', { name: 'Refresh' }))
  await screen.findByRole('alert')
  for (let n = 0; n < 4; n++) await act(async () => { answers[n]?.() })
  expect(screen.getAllByText('1 KB')).toHaveLength(4)
})
