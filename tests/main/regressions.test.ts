import fsp from 'node:fs/promises'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { createAccounts } from '../../src/main/accounts'
import { EngineError, type EngineClient } from '../../src/main/engine/client'
import { createApi, type ApiDeps } from '../../src/main/ipc'
import { scan } from '../../src/main/planner/scan'
import { copyFile, LOCAL } from '../../src/main/providers/types'
import { exportCsv, summary } from '../../src/main/report'
import { openStore } from '../../src/main/store'
import { createDrive } from '../../src/main/providers/drive'
import { copyItem } from '../../src/main/transfer/copy-item'
import { classify, friendlyMessage } from '../../src/main/transfer/errors'
import { place } from '../../src/main/transfer/place'
import { TransferRunner, type RunnerOptions } from '../../src/main/transfer/runner'
import type { PlannedItem, SourceEntry } from '../../src/shared/types'
import { tempDir, testEngine } from '../helpers/engine'
import { fakeClient } from '../helpers/fake-client'
import { docx } from '../helpers/files'
import { entry, item, transfer } from '../helpers/items'
import { limit } from '../helpers/speed'
import { treeProvider } from '../helpers/tree'

// Each test pins a bug that an audit found.
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const newStore = () => {
  const s = openStore(join(tempDir(), 'd.sqlite'))
  s.accounts.save({ id: 'a1', service: 'dropbox', label: 'Team files', status: 'ok' })
  return s
}
type Store = ReturnType<typeof newStore>
const apiFor = (store: Store, over: Partial<ApiDeps>) => createApi({
  store, client: () => fakeClient(() => ({})), runner: {} as never, updates: {} as never, platform: 'win32', providers: { drive: treeProvider({}), dropbox: treeProvider({}) },
  accounts: { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(), markNeedsSignIn: vi.fn(), refresh: vi.fn() },
  chooseFolder: async () => null, chooseSaveFile: async () => null, openPath: async () => {}, openExternal: async () => {}, onFound: () => {}, setMode: () => {}, ...over
})
const runnerFor = (store: Store, over: Partial<RunnerOptions> = {}) => new TransferRunner({
  store, client: () => fakeClient(() => ({})), provider: () => treeProvider({}), platform: 'win32', reviveEngine: async () => {},
  isOnline: async () => true, onSignInNeeded: () => {}, keepAwake: () => {}, ...over
})
const idle = async (r: TransferRunner): Promise<void> => { while (r.busy) await sleep(10) }

test('copying again notices an edited file at the top of the account', async () => {
  const [store, dest] = [newStore(), tempDir()]
  const old = entry({ name: 'top.txt', location: { fs: 'a1:/', remote: 'top.txt', id: null }, hashes: { md5: 'old' } })
  const edited = { ...old, size: 99, modified: '2026-06-01T00:00:00.000Z', hashes: { md5: 'new' } }
  writeFileSync(join(dest, 'top.txt'), '0123456789')
  const s = statSync(join(dest, 'top.txt'))
  store.records.save(dest, { service: 'drive', itemKey: old.key, sourcePath: 'top.txt', modified: old.modified, hashes: old.hashes, outputs: [{ format: 'original', relPath: 'top.txt', size: s.size, mtimeMs: s.mtimeMs }] })
  store.transfers.create(transfer({ id: 'old', state: 'finished', destRoot: dest, selection: [{ entry: old, parents: [] }] }), [])
  const provider = { ...treeProvider({}), roots: () => Promise.resolve([edited]) }
  const reply = await apiFor(store, { providers: { drive: provider, dropbox: provider } }).dispatch('transfers.copyAgain', ['old'])
  expect(reply).toMatchObject({ value: { summary: { toCopy: 1, unchanged: 0 } } })
})

test.each([
  [`couldn't fetch token: Post "https://oauth2.googleapis.com/token": dial tcp: lookup oauth2.googleapis.com: no such host`, { kind: 'retry', network: true }],
  ["couldn't fetch token: oauth2: cannot fetch token: 503 Service Unavailable", { kind: 'retry', network: false }],
  [`couldn't fetch token: oauth2: cannot fetch token: 400 Bad Request Response: {"error": "invalid_grant"}`, { kind: 'pause', reason: 'signIn' }],
  ['database or disk is full', { kind: 'pause', reason: 'diskFull' }]
])('%s is understood', (text, verdict) => { expect(classify(new EngineError(500, text))).toEqual(verdict) })

test('a lookup that fails offline does not promise to continue by itself', () => {
  expect(friendlyMessage(new EngineError(500, 'dial tcp: no such host'))).toBe('There is no internet connection. Try again when it returns.')
})

test('one brief network error does not throw away a whole scan', async () => {
  let calls = 0
  const inside = Array.from({ length: 50 }, (_, k) => entry({ name: `d${k}`, kind: 'folder' }))
  const provider = { ...treeProvider({}), list: async (_c: EngineClient, folder: SourceEntry) => {
    if (folder.name === 'root') return inside
    if (++calls === 40) throw new EngineError(500, 'read tcp: connection reset by peer')
    return []
  } }
  let found = 0
  for await (const _ of scan(provider, () => fakeClient(() => ({})), [{ entry: entry({ name: 'root', kind: 'folder' }), parents: [] }], new AbortController().signal, () => {}, 'a1')) found++
  expect(found).toBe(51)
})

test('a scan that is waiting to try again can be canceled', async () => {
  const cancel = new AbortController()
  const provider = { ...treeProvider({}), list: () => Promise.reject(new EngineError(500, 'connection reset')) }
  const scanning = (async () => { for await (const _ of scan(provider, () => fakeClient(() => ({})), [{ entry: entry({ name: 'root', kind: 'folder' }), parents: [] }], cancel.signal, () => {}, 'a1')); })()
  setTimeout(() => { cancel.abort() }, 50)
  const start = Date.now()
  await expect(scanning).rejects.toThrow()
  expect(Date.now() - start).toBeLessThan(800)
})

test('a second sign-in is refused, and the first can still be canceled', async () => {
  const store = newStore()
  let stopped = 0
  const client = { ...fakeClient((m) => { if (m === 'config/oauthstop') stopped++; return {} }), startJob: async () => 1, waitJob: async () => { while (!stopped) await sleep(20); throw new Error('stopped') } }
  const providers = { drive: treeProvider({}), dropbox: treeProvider({}) }
  const api = apiFor(store, { client: () => client, providers, accounts: createAccounts({ client: () => client, store, providers, timeoutMs: 4000 }) })
  const first = api.dispatch('accounts.connect', ['drive', 'x'])
  await sleep(50)
  expect(await api.dispatch('accounts.connect', ['drive', 'y'])).toMatchObject({ ok: false, message: 'Another sign-in is already open.' })
  await api.dispatch('accounts.cancelConnect', [])
  expect(await first).toMatchObject({ ok: false, message: 'Sign-in was canceled.' })
})

test('a converted file placed just before a crash is not copied twice', async () => {
  const [src, dest, engine] = [tempDir(), tempDir(), await testEngine()]
  writeFileSync(join(src, 'p.docx'), docx())
  const provider = { ...treeProvider({}), fetchCall: (_e: unknown, _f: unknown, file: string) => copyFile(LOCAL + src, 'p.docx', file) }
  let saved = item('i1', { entry: entry({ name: 'Plan', kind: 'googleDoc', size: null }), outputs: [{ format: 'docx', relPath: 'Plan.docx', state: 'pending', check: null, error: null }] })
  const context = { client: engine.client, provider, destRoot: dest, tag: 't1', platform: 'win32' as const, signal: new AbortController().signal }
  const crash = copyItem({ ...context, commit: (i, record) => { if (record) throw new Error('power cut'); saved = structuredClone(i) } }, saved)
  await crash.catch(() => {})
  expect(readdirSync(dest)).toEqual(['Plan.docx'])
  let records = 0
  const done = await copyItem({ ...context, commit: (_i, record) => { if (record) records++ } }, { ...saved, state: 'pending', outputs: saved.outputs.map((o) => ({ ...o, state: 'pending', error: null })) })
  await engine.stop()
  expect(readdirSync(dest)).toEqual(['Plan.docx'])
  expect(done).toMatchObject({ state: 'copied', outputs: [{ check: 'exported' }] })
  expect(records).toBe(1)
})

test.each(['cancel', 'resume'] as const)('%s removes temporary files that a crash left behind', async (action) => {
  const [store, dest] = [newStore(), tempDir()]
  mkdirSync(join(dest, 'Sub'))
  const left = ['.overeasy-t1-i0-original.part', '.overeasy-t1-i0-original.part.1a2b.partial'].map((n) => join(dest, 'Sub', n))
  const others = [join(dest, 'Sub', '.overeasy-t2-i0-original.part'), join(dest, 'Sub', 'mine.txt')]
  for (const file of [...left, ...others]) writeFileSync(file, 'half')
  store.transfers.create(transfer({ destRoot: dest, state: 'paused' }), [item('i0', { outputs: [{ format: 'original', relPath: 'Sub/i0.txt', state: 'pending', check: null, error: null }] })])
  const r = runnerFor(store, { copyItem: async (c, i) => { const done: PlannedItem = { ...i, state: 'copied' }; c.commit(done, null); return done } })
  await r[action]('t1')
  await idle(r)
  expect(left.filter((f) => existsSync(f))).toEqual([])
  expect(others.every((f) => existsSync(f))).toBe(true)
})

test('a successful retry drops the old failure note', async () => {
  const store = newStore()
  let fail = true
  store.transfers.create(transfer({ destRoot: tempDir() }), [item('i0', { notes: ['Saved as "x"'] })])
  const r = runnerFor(store, { copyItem: async (c, i) => { if (fail) throw new TypeError('bug'); const d: PlannedItem = { ...i, state: 'copied' }; c.commit(d, null); return d } })
  await r.start('t1'); await idle(r)
  fail = false
  await r.retryFailed('t1'); await idle(r)
  expect(store.transfers.items('t1', { offset: 0, limit: 5 })[0]).toMatchObject({ state: 'copied', notes: ['Saved as "x"'] })
})

test('retrying explains itself when only unreadable folders failed', async () => {
  const store = newStore()
  store.transfers.create(transfer({ destRoot: tempDir(), state: 'finished' }), [item('i0', { state: 'failed', outputs: [], entry: entry({ kind: 'folder', name: 'Locked' }) })])
  await expect(runnerFor(store).retryFailed('t1')).rejects.toThrow('Copy again')
  expect(store.transfers.get('t1').state).toBe('finished')
})

test('a failed save waits for the other files before pausing', async () => {
  const store = newStore()
  let now = 0
  let atPause = -1
  store.transfers.create(transfer({ destRoot: tempDir() }), Array.from({ length: 8 }, (_, n) => item(`i${n}`)))
  const real = store.transfers.saveItem
  let broken = false
  store.transfers.saveItem = (id, i) => { if (broken && i.id === 'i0') throw new Error('database or disk is full'); real(id, i) }
  const r = runnerFor(store, { copyItem: async (c, i) => {
    now++
    try { if (i.id === 'i0') { await sleep(50); broken = true; c.commit(i, null) } await sleep(300); return { ...i, state: 'copied' } } finally { now-- }
  } })
  r.on('progress', (p) => { if (p.state === 'paused' && atPause < 0) atPause = now })
  await r.start('t1'); await idle(r)
  expect(atPause).toBe(0)
  expect(store.transfers.get('t1')).toMatchObject({ state: 'paused', pauseReason: 'diskFull' })
})

test('a copy that ends while its state cannot be saved still reports that it stopped', async () => {
  const store = newStore()
  store.transfers.create(transfer({ destRoot: tempDir() }), [item('i0')])
  const real = store.transfers.setState
  store.transfers.setState = (id, state, reason) => { if (state !== 'running') throw new Error('database or disk is full'); real(id, state, reason) }
  const r = runnerFor(store, { copyItem: async (_c, i) => ({ ...i, state: 'copied' }) })
  await r.start('t1'); await idle(r); await sleep(20)
  expect(r.latest?.state).toBe('finished')
})

test('a copy that was offline at the last quit carries on by itself', async () => {
  vi.useFakeTimers()
  try {
    const store = newStore()
    store.transfers.create(transfer({ destRoot: tempDir(), state: 'paused', pauseReason: 'offline' }), [])
    const r = runnerFor(store)
    r.resumeWhenOnline()
    await vi.advanceTimersByTimeAsync(11_000)
    vi.useRealTimers()
    await sleep(50); await idle(r)
    expect(store.transfers.get('t1').state).toBe('finished')
  } finally { vi.useRealTimers() }
})

test.each(['a1,token_url="http://evil.example/":', 'a1,show_all_gdocs=true,service_account_file=C:', 'a1:/../b', 'a2:'])('the location %s is refused', async (fs) => {
  const list = vi.fn(async () => [])
  const provider = { ...treeProvider({}), list }
  const api = apiFor(newStore(), { providers: { drive: provider, dropbox: provider } })
  expect(await api.dispatch('browse.list', ['a1', entry({ kind: 'folder', location: { fs, remote: '', id: null } })])).toMatchObject({ ok: false })
  expect(list).not.toHaveBeenCalled()
})

test('the CSV report gives the reason for a file that kept failing', async () => {
  const [store, dir] = [newStore(), tempDir()]
  store.transfers.create(transfer({ destRoot: dir }), [item('i0')])
  const r = runnerFor(store, { copyItem: async () => { throw new TypeError('bug') } })
  await r.start('t1'); await idle(r)
  await exportCsv(store, 't1', join(dir, 'report.csv'))
  expect(readFileSync(join(dir, 'report.csv'), 'utf8')).toContain("i0.txt,,Failed,,It couldn't be copied.,")
})

test('totals and reports stay quick for a very large copy', async () => {
  const [store, dir] = [newStore(), tempDir()]
  store.transfers.create(transfer({ destRoot: dir }), Array.from({ length: 60_000 }, (_, n) => item(`i${n}`, { state: 'copied' })))
  const start = performance.now()
  expect(summary(store, 't1').bytes).toBe(600_000)
  expect(store.transfers.sizes('t1')).toEqual({ bytesDone: 600_000, bytesKnown: 600_000 })
  expect(performance.now() - start).toBeLessThan(limit(3000)) // reading every page from the start took over 10 seconds
  await exportCsv(store, 't1', join(dir, 'report.csv'))
  expect(performance.now() - start).toBeLessThan(limit(8000))
}, 60_000)

test('a temporary file that cannot be removed does not make a second copy', async () => {
  const dir = tempDir()
  writeFileSync(join(dir, 'part'), 'x')
  const rm = vi.spyOn(fsp, 'rm').mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EPERM' }))
  expect(await place(join(dir, 'part'), join(dir, 'done'))).toBe('placed')
  rm.mockRestore()
})

test('a Google shortcut is listed even beside its own target', async () => {
  const listed = (over: object) => ({ Path: 'Plan', Name: 'Plan', Size: 5, MimeType: 'text/plain', ModTime: '2026-01-01T00:00:00Z', IsDir: false, ...over })
  const client = fakeClient(() => ({ list: [listed({ ID: 'target' }), listed({ ID: 'target\tshortcut' })] }))
  const entries = await createDrive({ googleId: 'x', googleSecret: 'x', dropboxKey: '', dropboxSecret: '' }).list(client, entry({ kind: 'folder', location: { fs: 'a1:', remote: '', id: null } }))
  expect(new Set(entries.map((e) => e.key)).size).toBe(2)
  expect(entries.map((e) => e.location.id)).toEqual(['target', 'target'])
})

test('browsing starts the copying engine again if it stopped', async () => {
  let alive = false
  const provider = { ...treeProvider({}), roots: async () => { if (!alive) throw new EngineError(0, 'engine not reachable'); return [] } }
  const api = apiFor(newStore(), { providers: { drive: provider, dropbox: provider }, reviveEngine: async () => { alive = true } })
  expect(await api.dispatch('browse.roots', ['a1'])).toEqual({ ok: true, value: [] })
})

test.each(['cancel', 'pause'] as const)('%s during the cleanup before a resume is honored', async (action) => {
  const store = newStore()
  const output = (n: number) => ({ format: 'original' as const, relPath: `d${n}/x`, state: 'pending' as const, check: null, error: null })
  store.transfers.create(transfer({ destRoot: tempDir(), state: 'paused' }), Array.from({ length: 1500 }, (_, n) => item(`i${n}`, { outputs: [output(n)] })))
  const r = runnerFor(store, { copyItem: async (c, i) => { await sleep(20); const d: PlannedItem = { ...i, state: 'copied' }; c.commit(d, null); return d } })
  const starting = r.start('t1')
  await (action === 'cancel' ? r.cancel('t1') : r.pause())
  await starting; await sleep(50)
  expect(r.busy).toBe(false)
  expect(store.transfers.get('t1').state).toBe(action === 'cancel' ? 'canceled' : 'paused')
  expect(store.transfers.counts('t1').copied).toBe(0)
})

test('a retry that cannot start keeps the failures and their reasons', async () => {
  const store = newStore()
  store.accounts.remove('a1')
  store.transfers.create(transfer({ destRoot: tempDir(), state: 'finished' }), [item('i0', { state: 'failed', outputs: [{ format: 'original', relPath: 'a', state: 'failed', check: null, error: 'reason' }] })])
  await expect(runnerFor(store).retryFailed('t1')).rejects.toThrow('no longer connected')
  expect(store.transfers.items('t1', { offset: 0, limit: 1 })[0]).toMatchObject({ state: 'failed', outputs: [{ error: 'reason' }] })
})

test('a scan carries on after the engine stops', async () => {
  let revived = 0
  const provider = { ...treeProvider({}), list: async () => { if (revived === 0) throw new EngineError(0, 'engine not reachable'); return [entry()] } }
  const found: string[] = []
  const start = Date.now()
  for await (const f of scan(provider, () => fakeClient(() => ({})), [{ entry: entry({ name: 'root', kind: 'folder' }), parents: [] }], new AbortController().signal, () => {}, 'a1', async () => { revived++ })) found.push(f.entry.name)
  expect(found).toEqual(['root', 'plan.txt'])
  expect(Date.now() - start).toBeLessThan(5000)
})

test('a stopped engine is not described as a busy service', () => {
  expect(friendlyMessage(new EngineError(0, 'engine not reachable'))).toBe('The app lost touch with the part that reaches your accounts. Try again, or restart the app if it keeps happening.')
})

test('a copy waiting for the internet carries on after a different copy finishes', async () => {
  const store = newStore()
  store.transfers.create(transfer({ id: 'waiting', destRoot: tempDir(), state: 'paused', pauseReason: 'offline' }), [])
  store.transfers.create(transfer({ id: 'other', destRoot: tempDir() }), [])
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const r = runnerFor(store)
    r.resumeWhenOnline()
    await r.start('other')
    while (r.busy) await new Promise((next) => setImmediate(next))
    await vi.advanceTimersByTimeAsync(11_000)
    const giveUp = performance.now() + limit(3000) // by the clock, because a slow disk can take any number of turns
    while (performance.now() < giveUp && (r.busy || store.transfers.get('waiting').state !== 'finished')) await new Promise((next) => setImmediate(next))
    expect(store.transfers.get('waiting').state).toBe('finished')
  } finally { vi.useRealTimers() }
})

test.each([['the item', 'a1:', 'a2:', false], ['a folder above it', 'a2:', 'a1:', false], ['nothing', 'a2:', 'a2:', true]])('a copy is refused when %s belongs to a different account', async (_what, itemFs, parentFs, ok) => {
  const [store, dest] = [newStore(), tempDir()]
  store.accounts.save({ id: 'a2', service: 'drive', label: 'Other files', status: 'ok' })
  const list = vi.fn(async () => [])
  const api = apiFor(store, { chooseFolder: async () => dest, providers: { drive: { ...treeProvider({}), list }, dropbox: treeProvider({}) } })
  const at = (fs: string, name: string) => entry({ name, kind: 'folder', location: { fs, remote: '', id: null } })
  await api.dispatch('plan.chooseFolder', [])
  const reply = await api.dispatch('plan.create', [{ accountId: 'a2', selection: [{ entry: at(itemFs, 'F'), parents: [at(parentFs, 'P')] }], folder: dest, newFolder: false, formats: { office: true, pdf: true } }])
  expect(reply).toMatchObject(ok ? { ok } : { ok, message: 'That item belongs to a different account.' })
  expect(store.transfers.list()).toHaveLength(ok ? 1 : 0)
  expect(list).toHaveBeenCalledTimes(ok ? 1 : 0)
})
