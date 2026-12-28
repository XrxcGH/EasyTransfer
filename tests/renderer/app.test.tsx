// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { App } from '../../src/renderer/App'
import { ApiError } from '../../src/renderer/api'
import { bytes } from '../../src/renderer/format'
import type { PlanResult } from '../../src/shared/ipc'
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
