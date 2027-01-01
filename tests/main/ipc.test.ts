import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { EngineError } from '../../src/main/engine/client'
import { createApi, type ApiDeps } from '../../src/main/ipc'
import { openStore, type Store } from '../../src/main/store'
import { UserError } from '../../src/main/user-error'
import { SOURCE_URL } from '../../src/shared/app-info'
import type { PlanResult } from '../../src/shared/ipc'
import type { SourceEntry } from '../../src/shared/types'
import { tempDir } from '../helpers/engine'
import { fakeClient } from '../helpers/fake-client'
import { entry, item, transfer } from '../helpers/items'
import { treeProvider } from '../helpers/tree'

let store: Store
let parent: string
const top: SourceEntry = entry({ name: 'Top', key: 'Top', kind: 'folder', size: null, location: { fs: 'a1,root_folder_id=1:', remote: '', id: '1' } })
const file = entry({ name: 'a.txt', location: { fs: 'a1:', remote: 'a.txt', id: '2' } })
beforeEach(() => {
  parent = tempDir()
  store = openStore(join(tempDir(), 'data.sqlite'))
  store.accounts.save({ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' })
})
function api(over: Partial<ApiDeps> = {}) {
  const runner = { busy: false, latest: null, start: vi.fn(), pause: vi.fn(), resume: vi.fn(), cancel: vi.fn(), retryFailed: vi.fn() }
  const openExternal = vi.fn((_url: string) => Promise.resolve())
  const updates = { status: vi.fn(), check: vi.fn(), get: vi.fn(), setAutomatic: vi.fn() }
  const a = createApi({
    store, client: () => fakeClient(() => ({ bytes: 42, count: 1 })), runner: runner as unknown as ApiDeps['runner'], updates, platform: 'win32',
    accounts: { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn() },
    providers: { drive: treeProvider({ Top: [file] }), dropbox: { ...treeProvider({}), service: 'dropbox', registered: false } },
    chooseFolder: () => Promise.resolve(parent), chooseSaveFile: () => Promise.resolve(null), openPath: vi.fn(() => Promise.resolve()),
    openExternal, onFound: () => {}, setMode: () => {}, ...over
  })
  return { call: a.dispatch, runner, openExternal }
}
const request = (over = {}) => ({ accountId: 'a1', selection: [{ entry: top, parents: [] }], folder: parent, newFolder: true, formats: { office: true, pdf: true }, ...over })
const value = <T>(reply: { ok: boolean; value?: unknown }): T => { expect(reply).toMatchObject({ ok: true }); return reply.value as T }

test('refuses unknown requests and wrong shapes', async () => {
  const { call } = api()
  for (const [method, args] of [['nope', []], ['__proto__', []], ['accounts.connect', ['icloud', 'x']], ['transfers.items', ['t1', -1, null]],
    ['browse.roots', [{}]], ['accounts.list', ['extra']]] as [string, unknown[]][]) {
    expect(await call(method, args)).toMatchObject({ ok: false })
  }
})

test('lists the services this build can use', async () => {
  expect(value(await api().call('accounts.services', []))).toEqual([
    { id: 'drive', name: 'Google Drive', registered: true }, { id: 'dropbox', name: 'Google Drive', registered: false }])
})

test('shows friendly text, with the raw error only as details', async () => {
  const providers = { drive: treeProvider({ Top: new EngineError(500, 'googleapi: Error 403: forbidden') }), dropbox: treeProvider({}) }
  expect(await api({ providers }).call('browse.list', ['a1', top])).toEqual({
    ok: false, message: "Your account isn't allowed to read it.", details: 'googleapi: Error 403: forbidden' })
})

test('marks an account whose sign-in has expired', async () => {
  const providers = { drive: treeProvider({ Top: new EngineError(500, 'invalid_grant') }), dropbox: treeProvider({}) }
  const accounts = { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn() }
  await api({ providers, accounts }).call('browse.list', ['a1', top])
  expect(accounts.markNeedsSignIn).toHaveBeenCalledWith('a1')
})

test('only browses inside the chosen account', async () => {
  const outside = { ...top, location: { fs: ':local:C:/', remote: '', id: null } }
  const other = { ...top, location: { fs: 'a12:', remote: '', id: null } }
  for (const bad of [outside, other]) {
    expect(await api().call('browse.list', ['a1', bad])).toMatchObject({ ok: false })
    expect(await api().call('browse.size', ['a1', bad])).toMatchObject({ ok: false })
  }
})

test('plans into a new dated folder without creating it yet', async () => {
  const { call } = api()
  await call('plan.chooseFolder', [])
  const plan = value<PlanResult>(await call('plan.create', [request()]))
  expect(plan.destRoot.startsWith(join(parent, 'Team files 20'))).toBe(true)
  expect(existsSync(plan.destRoot)).toBe(false)
  expect(plan.summary).toMatchObject({ files: 1, folders: 1, toCopy: 2 })
  expect(store.transfers.get(plan.transferId)).toMatchObject({ state: 'planned', accountLabel: 'Team files' })
})

test('can copy straight into the chosen folder', async () => {
  const { call } = api()
  await call('plan.chooseFolder', [])
  expect(value<PlanResult>(await call('plan.create', [request({ newFolder: false })])).destRoot).toBe(parent)
})

test('only writes to a folder the person picked', async () => {
  expect(await api().call('plan.create', [request()])).toMatchObject({ ok: false })
})

test('refuses an empty selection and no formats', async () => {
  const { call } = api()
  await call('plan.chooseFolder', [])
  expect(await call('plan.create', [request({ selection: [] })])).toMatchObject({ ok: false })
  expect(await call('plan.create', [request({ formats: { office: false, pdf: false } })])).toMatchObject({ ok: false })
})

test('copy again uses the same folder and selection', async () => {
  store.transfers.create(transfer({ id: 'old', state: 'finished', destRoot: parent, selection: [{ entry: top, parents: [] }] }), [])
  const plan = value<PlanResult>(await api().call('transfers.copyAgain', ['old']))
  expect(plan).toMatchObject({ destRoot: parent, summary: { files: 1 } })
  expect(plan.transferId).not.toBe('old')
})

test('copy again explains a missing drive instead of starting over', async () => {
  store.transfers.create(transfer({ id: 'old', state: 'finished', destRoot: join(parent, 'gone'), selection: [{ entry: top, parents: [] }] }), [])
  expect(await api().call('transfers.copyAgain', ['old'])).toMatchObject({ ok: false, message: "The destination isn't available. Reconnect the drive, then try again." })
})

test('history leaves out plans that were never started', async () => {
  store.transfers.create(transfer({ id: 'draft' }), [])
  store.transfers.create(transfer({ id: 'real', state: 'finished' }), [item('1', { state: 'copied' })])
  const rows = value<{ id: string }[]>(await api().call('transfers.history', []))
  expect(rows).toMatchObject([{ id: 'real', accountLabel: 'Team files', counts: { copied: 1 } }])
})

test('a new plan replaces an unused one', async () => {
  store.transfers.create(transfer({ id: 'draft' }), [item('1')])
  const { call } = api()
  await call('plan.chooseFolder', [])
  await call('plan.create', [request()])
  expect(store.transfers.list().map((t) => t.id)).not.toContain('draft')
})

test('scanning can be canceled', async () => {
  const provider = treeProvider({ Top: [file] })
  const slow = { ...provider, list: async (...args: Parameters<typeof provider.list>) => { await new Promise((r) => setTimeout(r, 50)); return provider.list(...args) } }
  const { call } = api({ providers: { drive: slow, dropbox: slow } })
  await call('plan.chooseFolder', [])
  const planning = call('plan.create', [request()])
  await call('plan.cancel', [])
  expect(await planning).toMatchObject({ ok: false, message: 'Canceled.' })
  expect(store.transfers.list()).toEqual([])
})

test('opens only web pages of the services', async () => {
  const { call, openExternal } = api()
  expect(await call('openLink', ['https://drive.google.com/open?id=1'])).toMatchObject({ ok: true })
  expect(await call('openLink', ['https://www.dropbox.com/home/a'])).toMatchObject({ ok: true })
  for (const bad of ['http://drive.google.com/', 'file:///C:/x', 'https://evil.com/drive.google.com', 'https://drive.google.com.evil.com/', 'https://a@evil.com', 'javascript:1']) {
    expect(await call('openLink', [bad])).toMatchObject({ ok: false })
  }
  expect(openExternal).toHaveBeenCalledTimes(2)
})

test("opens the app's own source page, and nothing else on GitHub", async () => {
  const { call, openExternal } = api()
  expect(await call('openLink', [SOURCE_URL])).toMatchObject({ ok: true })
  for (const bad of ['https://github.com/', 'https://github.com/XrxcGH/OverEasy-other', 'https://github.com/XrxcGH/OverEasy/../other', 'https://x@github.com/XrxcGH/OverEasy', 'http://github.com/XrxcGH/OverEasy', 'https://groundworkrobotics.org/']) {
    expect(await call('openLink', [bad])).toMatchObject({ ok: false })
  }
  expect(openExternal.mock.calls).toEqual([['https://github.com/XrxcGH/OverEasy']])
})

test('the mode is only ever dark or light', async () => {
  const setMode = vi.fn()
  const { call } = api({ setMode })
  for (const mode of ['dark', 'light']) expect(await call('setMode', [mode])).toMatchObject({ ok: true })
  for (const bad of [['blue'], [''], [], ['dark', 'light']]) expect(await call('setMode', bad)).toMatchObject({ ok: false })
  expect(setMode.mock.calls).toEqual([['dark'], ['light']])
})

test('an account in use cannot be removed', async () => {
  store.transfers.create(transfer({ id: 't', state: 'running' }), [])
  expect(await api().call('accounts.remove', ['a1', true])).toMatchObject({ ok: false, message: 'This account is being used by a copy. Pause or cancel it first.' })
})

test('removing an account with paused copies needs a yes, which cancels them first', async () => {
  const steps: string[] = []
  const runner = { busy: false, latest: null, cancel: vi.fn(async (id: string) => { steps.push(`cancel ${id}`); store.transfers.setState(id, 'canceled', null) }) }
  const accounts = { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(async (id: string, cancelCopies: () => Promise<void>) => { steps.push(`forget ${id}`); await cancelCopies(); steps.push(`remove ${id}`) }), markNeedsSignIn: vi.fn(), refresh: vi.fn() }
  for (const [id, state, accountId] of [['p1', 'paused', 'a1'], ['p2', 'paused', 'a1'], ['done', 'finished', 'a1'], ['other', 'paused', 'a2']] as const) {
    store.transfers.create(transfer({ id, state, accountId }), [])
  }
  const { call } = api({ runner: runner as unknown as ApiDeps['runner'], accounts })
  expect(value(await call('accounts.paused', ['a1']))).toBe(2)
  expect(await call('accounts.remove', ['a1', false])).toMatchObject({ ok: false, message: "2 paused copies need this account. Cancel them first, or keep the account." })
  expect(steps).toEqual([])
  expect(await call('accounts.remove', ['a1', true])).toMatchObject({ ok: true })
  expect(steps[0]).toBe('forget a1') // the step that can fail comes before anything is canceled
  expect(steps.slice(1, 3).toSorted()).toEqual(['cancel p1', 'cancel p2'])
  expect(steps.at(-1)).toBe('remove a1')
})

test('an account stays if one of its copies carries on while it is being removed', async () => {
  store.transfers.create(transfer({ id: 't', state: 'paused' }), [])
  const accounts = { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn() }
  const reviveEngine = async (): Promise<void> => { store.transfers.setState('t', 'running', null) }
  expect(await api({ accounts, reviveEngine }).call('accounts.remove', ['a1', true])).toMatchObject({ ok: false, message: 'This account is being used by a copy. Pause or cancel it first.' })
  expect(accounts.remove).not.toHaveBeenCalled()
})

test('a copy that carries on just as its account is removed is canceled too', async () => {
  store.transfers.create(transfer({ id: 't', state: 'paused' }), [])
  const runner = { busy: false, latest: null, cancel: vi.fn() }
  const accounts = { connect: vi.fn(), reconnect: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn(),
    remove: vi.fn(async (_id: string, cancelCopies: () => Promise<void>) => { store.transfers.setState('t', 'running', null); await cancelCopies() }) }
  expect(await api({ accounts, runner: runner as unknown as ApiDeps['runner'] }).call('accounts.remove', ['a1', true])).toMatchObject({ ok: true })
  expect(runner.cancel).toHaveBeenCalledWith('t')
})

test('gives the finished and total size of a copy', async () => {
  store.transfers.create(transfer({ id: 't', state: 'paused' }), [item('a', { state: 'copied' }), item('b')])
  expect(await api().call('transfers.sizes', ['t'])).toEqual({ ok: true, value: store.transfers.sizes('t') })
  expect(store.transfers.sizes('t').bytesKnown).toBe(2 * store.transfers.sizes('t').bytesDone)
})

test('gives the size of a folder, or nothing if it cannot be read', async () => {
  expect(value(await api().call('browse.size', ['a1', top]))).toBe(42)
  const client = () => fakeClient(() => { throw new EngineError(500, 'x') })
  expect(value(await api({ client }).call('browse.size', ['a1', top]))).toBeNull()
})

test('passes on messages meant for people', async () => {
  const accounts = { connect: vi.fn(() => Promise.reject(new UserError('Sign-in was canceled.', 'raw'))), reconnect: vi.fn(), remove: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn() }
  expect(await api({ accounts }).call('accounts.connect', ['drive', 'Team files'])).toEqual({ ok: false, message: 'Sign-in was canceled.', details: 'raw' })
})
