// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Accounts } from '../../src/renderer/screens/Accounts'
import { Choose } from '../../src/renderer/screens/Choose'
import { ApiError } from '../../src/renderer/api'
import type { SourceEntry } from '../../src/shared/types'
import { entry } from '../helpers/items'
import { fakeApi, planResult, show } from './setup'

const folder = (name: string, key = name): SourceEntry => entry({ name, key, kind: 'folder', size: null })
function withFiles() {
  const api = fakeApi()
  api.browse.roots.mockResolvedValue([folder('My Drive', 'my-drive')] as never)
  api.browse.list.mockImplementation((async (_id: string, f: SourceEntry) =>
    f.key === 'my-drive' ? [folder('Photos'), entry({ name: 'a.txt', key: 'a' })] : [entry({ name: 'b.txt', key: 'b' })]) as never)
  return api
}
const item = (name: string) => screen.findByRole('treeitem', { name: new RegExp(name) })

test('opens folders only when asked, and ticks what is inside', async () => {
  const api = withFiles()
  const { user } = show(<Choose api={api} onPlanned={() => {}} onAccounts={() => {}} />)
  await user.click(within(await item('My Drive')).getByRole('button', { name: 'Open My Drive' }))
  expect(api.browse.list).toHaveBeenCalledTimes(1)
  await user.click(within(await item('Photos')).getByRole('checkbox'))
  expect((await item('My Drive')).getAttribute('aria-checked')).toBe('mixed')
  await user.click(within(await item('Photos')).getByRole('button', { name: 'Open Photos' }))
  expect((await item('b.txt')).getAttribute('aria-checked')).toBe('true')
})

test('works from the keyboard', async () => {
  const { user } = show(<Choose api={withFiles()} onPlanned={() => {}} onAccounts={() => {}} />)
  ;(await item('My Drive')).focus()
  await user.keyboard('{ArrowRight}')
  await item('Photos')
  await user.keyboard('{ArrowDown}{ArrowDown} ')
  expect((await item('a.txt')).getAttribute('aria-checked')).toBe('true')
  expect(document.activeElement).toBe(await item('a.txt'))
  await user.keyboard('{ArrowLeft}{ArrowLeft}')
  await waitFor(() => { expect(screen.queryByRole('treeitem', { name: /a\.txt/ })).toBeNull() })
})

test('shows sizes when they arrive, without holding up browsing', async () => {
  const api = withFiles()
  let answer: (n: number) => void = () => {}
  api.browse.size.mockImplementation((() => new Promise((done) => { answer = done })) as never)
  const { user } = show(<Choose api={api} onPlanned={() => {}} onAccounts={() => {}} />)
  await user.click(within(await item('My Drive')).getByRole('button', { name: 'Open My Drive' }))
  expect((await item('Photos')).textContent).not.toContain('MB')
  answer(42_000_000)
  await waitFor(async () => { expect((await item('Photos')).textContent).toContain('42 MB') })
})

test('sends the ticked items, folder, and formats for review', async () => {
  const api = withFiles()
  const onPlanned = vi.fn()
  const { user } = show(<Choose api={api} onPlanned={onPlanned} onAccounts={() => {}} />)
  const review = await screen.findByRole('button', { name: 'Review copy' })
  expect(review).toHaveProperty('disabled', true)
  await user.click(within(await item('My Drive')).getByRole('checkbox'))
  await user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await screen.findByText('D:/Backups')
  await user.click(screen.getByRole('checkbox', { name: /PDF/ }))
  await user.click(review)
  await waitFor(() => { expect(onPlanned).toHaveBeenCalledWith(planResult()) })
  expect(api.plan.create).toHaveBeenCalledWith(expect.objectContaining({ accountId: 'a1', folder: 'D:/Backups', newFolder: true, formats: { office: true, pdf: false } }))
})

test('keeps at least one format for Google files', async () => {
  const { user } = show(<Choose api={withFiles()} onPlanned={() => {}} onAccounts={() => {}} />)
  await user.click(await screen.findByRole('checkbox', { name: /PDF/ }))
  expect(screen.getByRole('checkbox', { name: /Office/ })).toHaveProperty('disabled', true)
})

test('a folder that cannot be opened can be tried again', async () => {
  const api = withFiles()
  api.browse.list.mockRejectedValueOnce(new ApiError("Your account isn't allowed to read it.", 'raw text') as never)
  const { user } = show(<Choose api={api} onPlanned={() => {}} onAccounts={() => {}} />)
  await user.click(within(await item('My Drive')).getByRole('button', { name: 'Open My Drive' }))
  expect((await screen.findByRole('alert')).textContent).toContain("Your account isn't allowed to read it.")
  await user.click(within(await item('My Drive')).getByRole('button', { name: 'Open My Drive' }))
  await item('Photos')
})

test('points to Accounts when none is connected', async () => {
  const api = fakeApi()
  api.accounts.list.mockResolvedValue([])
  const onAccounts = vi.fn()
  const { user } = show(<Choose api={api} onPlanned={() => {}} onAccounts={onAccounts} />)
  await user.click(await screen.findByRole('button', { name: 'Connect an account' }))
  expect(onAccounts).toHaveBeenCalled()
})

test('connects an account, and can cancel', async () => {
  const api = fakeApi()
  let finish: () => void = () => {}
  api.accounts.connect.mockImplementation(() => new Promise((_, fail) => { finish = () => { fail(new ApiError('Sign-in was canceled.', '')) } }))
  const { user } = show(<Accounts api={api} />)
  expect(await screen.findByRole('button', { name: 'Connect Dropbox' })).toHaveProperty('disabled', true)
  await user.type(screen.getByRole('textbox', { name: /Name/ }), 'Community')
  await user.click(screen.getByRole('button', { name: 'Connect Google Drive' }))
  expect(api.accounts.connect).toHaveBeenCalledWith('drive', 'Community')
  await user.click(await screen.findByRole('button', { name: 'Cancel sign-in' }))
  expect(api.accounts.cancelConnect).toHaveBeenCalled()
  finish()
  expect((await screen.findByRole('alert')).textContent).toContain('Sign-in was canceled.')
})

test('offers a new sign-in, and asks before removing', async () => {
  const api = fakeApi()
  api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'drive', label: 'Team files', status: 'needsSignIn' }])
  const { user } = show(<Accounts api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Sign in again' }))
  expect(api.accounts.reconnect).toHaveBeenCalledWith('a1')
  await user.click(await screen.findByRole('button', { name: 'Remove Team files' }))
  expect(api.accounts.remove).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Remove account' }))
  expect(api.accounts.remove).toHaveBeenCalledWith('a1', false)
})

test('says how many paused copies an account still has before it is removed', async () => {
  const api = fakeApi()
  api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' }])
  api.accounts.paused.mockResolvedValue(2)
  const { user } = show(<Accounts api={api} />)
  await user.click(await screen.findByRole('button', { name: 'Remove Team files' }))
  const question = await screen.findByText("2 paused copies from this account can't finish without it. Files you already copied stay where they are.")
  expect(question.nextElementSibling).toBe(screen.getByRole('button', { name: 'Keep' }))
  await user.click(screen.getByRole('button', { name: 'Keep' }))
  expect(api.accounts.remove).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Remove Team files' }))
  await user.click(await screen.findByRole('button', { name: 'Cancel copies and remove account' }))
  expect(api.accounts.remove).toHaveBeenCalledWith('a1', true)
})
