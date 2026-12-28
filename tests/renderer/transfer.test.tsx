// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { App } from '../../src/renderer/App'
import { History } from '../../src/renderer/screens/History'
import { Review } from '../../src/renderer/screens/Review'
import { Transfer } from '../../src/renderer/screens/Transfer'
import type { PauseReason } from '../../src/shared/types'
import { item } from '../helpers/items'
import { again, counts, fakeApi, planResult, progress, report, row, show } from './setup'

const none = () => {}

test('review says what will happen and what is not copied', async () => {
  show(<Review api={fakeApi()} plan={planResult({ unknownSizes: 2, converted: 2, renamed: 1, unsupported: 1 })} onStart={none} onBack={none} />)
  const text = document.body.textContent
  expect(text).toContain('3 files')
  expect(text).toMatch(/5 MB.*estimate/)
  expect(text).toContain('Sharing settings, comments, and version history are not copied.')
  expect(await screen.findByText(/2 online documents will be converted/)).toBeTruthy()
  expect(screen.getByText(/1 item can't be copied/)).toBeTruthy()
})

test('review warns about space and unknown files', () => {
  show(<Review api={fakeApi()} plan={planResult({ freeBytes: 1_000_000, unrecordedFilesPresent: true })} onStart={none} onBack={none} />)
  expect(document.body.textContent).toContain('Not enough free space')
  expect(document.body.textContent).toContain('already holds files')
})

test('review cannot start with nothing to copy', () => {
  show(<Review api={fakeApi()} plan={planResult({ toCopy: 0, unchanged: 3 })} onStart={none} onBack={none} />)
  expect(screen.getByRole('button', { name: 'Start copying' })).toHaveProperty('disabled', true)
  expect(document.body.textContent).toContain('Everything is already copied.')
})

test('review starts the copy', async () => {
  const api = fakeApi()
  const onStart = vi.fn()
  const { user } = show(<Review api={api} plan={planResult()} onStart={onStart} onBack={none} />)
  await user.click(screen.getByRole('button', { name: 'Start copying' }))
  expect(api.transfers.start).toHaveBeenCalledWith('t1')
  expect(onStart).toHaveBeenCalledWith('t1')
})

test('shows progress and can pause', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  await screen.findByRole('progressbar')
  act(() => { api.send(progress()) })
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25')
  expect(document.body.textContent).toContain('Top/a.txt')
  await user.click(screen.getByRole('button', { name: 'Pause' }))
  expect(api.transfers.pause).toHaveBeenCalled()
})

test.each([['only files without a size are left', 100], ['no file has a size', 0]])('gives no finishing time when %s', async (_when, known) => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ copied: 115, pending: 187 }) })])
  show(<Transfer api={api} id="t1" again={again()} />)
  await screen.findByRole('progressbar')
  act(() => { api.send(progress({ counts: counts({ copied: 115, pending: 187 }), bytesDone: known, bytesKnown: known, bytesPerSecond: 50 })) })
  expect(screen.getByText('Still to copy: 187 items')).toBeTruthy()
  expect(screen.queryByText(/Finishes in/)).toBeNull()
})

test('ignores progress from another transfer', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  show(<Transfer api={api} id="t1" again={again()} />)
  await screen.findByRole('progressbar')
  act(() => { api.send(progress({ transferId: 'other', current: ['Other/x'] })) })
  expect(document.body.textContent).not.toContain('Other/x')
})

test.each<[PauseReason, RegExp, string]>([
  ['user', /Paused/, 'Resume'], ['signIn', /sign in again/, 'Sign in again'], ['diskFull', /full/, 'Resume'], ['dailyLimit', /daily limit/, 'Resume'],
  ['offline', /internet/, 'Try now'], ['destinationMissing', /Reconnect the drive/, 'Resume'], ['engineStopped', /stopped unexpectedly/, 'Resume']
])('explains a pause: %s', async (pauseReason, message, action) => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'paused', pauseReason, counts: counts({ pending: 4 }) })])
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  expect((await screen.findByRole('status')).textContent).toMatch(message)
  await user.click(screen.getByRole('button', { name: action }))
  await waitFor(() => { expect(api.transfers.resume).toHaveBeenCalledWith('t1') })
})

test('while copying the bar is the only thing filled with the accent, and it is cut rather than stretched', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  show(<Transfer api={api} id="t1" again={again()} />)
  const bar = await screen.findByRole('progressbar')
  act(() => { api.send(progress()) })
  expect((bar.firstElementChild as HTMLElement).style.clipPath).toBe('inset(0px 75% 0px 0px)')
  expect(screen.getByRole('button', { name: 'Pause' }).classList).not.toContain('primary')
  act(() => { api.send(progress({ state: 'paused', pauseReason: 'user' })) })
  expect((await screen.findByRole('button', { name: 'Resume' })).classList).toContain('primary')
})

test('brings the question about stopping into view', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  const scroll = vi.mocked(Element.prototype.scrollIntoView)
  scroll.mockClear()
  await user.click(await screen.findByRole('button', { name: 'Cancel copy' }))
  expect(scroll.mock.contexts).toEqual([screen.getByText(/^Stop this copy/).parentElement])
})

test('asks before canceling', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  await user.click(await screen.findByRole('button', { name: 'Cancel copy' }))
  expect(api.transfers.cancel).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Stop and keep finished files' }))
  expect(api.transfers.cancel).toHaveBeenCalledWith('t1')
})

test('a paused copy opened again shows how much is done by size', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'paused', pauseReason: 'user', counts: counts({ copied: 2, pending: 1 }) })])
  api.transfers.sizes.mockResolvedValue({ bytesDone: 2_100_000, bytesKnown: 12_600_000_000 })
  show(<Transfer api={api} id="t1" again={again()} />)
  expect((await screen.findByRole('progressbar')).getAttribute('aria-valuenow')).toBe('0')
  expect(screen.getByText('Copied: 2.1 MB')).toBeTruthy()
  expect(screen.getByText('Still to copy: 13 GB')).toBeTruthy()
  expect(screen.getByText('2 of 3 items done')).toBeTruthy()
})

test('says that a file only partly copied starts again after a pause', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'paused', pauseReason: 'user' })])
  show(<Transfer api={api} id="t1" again={again()} />)
  expect(await screen.findByText('Paused. Finished files are safe. A file that was only partly copied starts again.')).toBeTruthy()
})

test('says Finished only when nothing needs attention', async () => {
  show(<Transfer api={fakeApi()} id="t1" again={again()} />)
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Finished')
})

test('counts failed and unsupported items as needing a check', async () => {
  const api = fakeApi()
  const c = counts({ copied: 4, failed: 2, unsupported: 1 })
  api.transfers.history.mockResolvedValue([row({ counts: c })])
  api.transfers.report.mockResolvedValue(report({ counts: c }))
  const bad = item('1', { state: 'failed', notes: ["It couldn't be copied."], details: ['raw reason'] })
  api.transfers.items.mockImplementation((async (_id: string, _o: number, state: string) => (state === 'failed' ? [bad] : [])) as never)
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Finished with 3 items to check')
  expect(await screen.findByText("It couldn't be copied.")).toBeTruthy()
  await user.click(screen.getByRole('button', { name: 'Retry failed' }))
  expect(api.transfers.retryFailed).toHaveBeenCalledWith('t1')
  await user.click(screen.getByRole('button', { name: 'Export CSV' }))
  await user.click(screen.getByRole('button', { name: 'Open folder' }))
  expect(api.transfers.exportCsv).toHaveBeenCalledWith('t1')
  expect(api.transfers.openFolder).toHaveBeenCalledWith('t1')
})

test('a retry that finishes at once updates the report, every time', async () => {
  const api = fakeApi()
  let c = counts({ copied: 4, failed: 2 })
  api.transfers.history.mockImplementation(async () => [row({ counts: c })])
  api.transfers.report.mockImplementation(async () => report({ counts: c }))
  const { user } = show(<Transfer api={api} id="t1" again={again()} />)
  for (const failed of [1, 0]) {
    await user.click(await screen.findByRole('button', { name: 'Retry failed' }))
    c = counts({ copied: 6 - failed, failed })
    act(() => { api.send({ transferId: 't1', state: 'finished', pauseReason: null, counts: c, bytesDone: 0, bytesKnown: 0, bytesPerSecond: 0, current: [] }) })
    await screen.findByRole('heading', { name: failed ? 'Finished with 1 item to check' : 'Finished' })
  }
  expect(screen.queryByRole('button', { name: 'Retry failed' })).toBeNull()
})

test('moves to the report when the copy finishes', async () => {
  const api = fakeApi()
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  show(<Transfer api={api} id="t1" again={again()} />)
  await screen.findByRole('progressbar')
  act(() => { api.send(progress({ state: 'finished', counts: counts({ copied: 4 }) })) })
  await waitFor(() => { expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Finished') })
})

test('history repeats a copy', async () => {
  const api = fakeApi()
  const start = vi.fn()
  const { user } = show(<History api={api} again={again({ start })} onOpen={none} />)
  await user.click(await screen.findByRole('button', { name: /Copy again/ }))
  expect(start).toHaveBeenCalledWith('t1')
})

test('opens on a copy that is still running', async () => {
  const api = fakeApi()
  api.transfers.current.mockResolvedValue(progress())
  api.transfers.history.mockResolvedValue([row({ state: 'running', counts: counts({ pending: 4 }) })])
  show(<App api={api} />)
  expect(await screen.findByRole('progressbar')).toBeTruthy()
})
