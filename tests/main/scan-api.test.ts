import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { createApi, type ApiDeps } from '../../src/main/ipc'
import { exportCsv, summary } from '../../src/main/report'
import { openStore } from '../../src/main/store'
import type { FilePage, PlanSummary, ScanRow, ScanSummary, ScanTotal, SourceEntry } from '../../src/shared/types'
import { tempDir } from '../helpers/engine'
import { fakeClient } from '../helpers/fake-client'
import { entry, transfer } from '../helpers/items'
import { treeProvider } from '../helpers/tree'

const at = (name: string, over: Partial<SourceEntry> = {}): SourceEntry => entry({ name, key: name, location: { fs: 'a1:', remote: name, id: null }, ...over })
const top = at('Top', { kind: 'folder', size: null })
const files = [at('=big.zip', { size: 900 }), at('notes.tmp', { size: 5 }), at('a.txt', { size: 10 })]
const all = { name: '', smallest: null, largest: null, after: null, before: null, type: null, sort: 'size' }

function setUp(over: Partial<ApiDeps> = {}) {
  const [store, dest] = [openStore(join(tempDir(), 'd.sqlite')), tempDir()]
  for (const id of ['a1', 'a2']) store.accounts.save({ id, service: 'drive', label: id, status: 'ok' })
  const provider = { ...treeProvider({ Top: files }), roots: async () => [top] }
  const onFound = vi.fn()
  const api = createApi({
    store, client: () => fakeClient(() => ({})), runner: {} as never, updates: {} as never, platform: 'win32', providers: { drive: provider, dropbox: provider },
    accounts: { connect: vi.fn(), reconnect: vi.fn(), remove: vi.fn(async (_id: string, cancelCopies: () => Promise<void>) => { await cancelCopies() }), markNeedsSignIn: vi.fn(), refresh: vi.fn() },
    chooseFolder: async () => dest, chooseSaveFile: async (name) => join(dest, name), openPath: async () => {}, openExternal: async () => {}, onFound, setMode: () => {}, ...over
  })
  const call = async <T>(method: string, ...args: unknown[]): Promise<T> => {
    const reply = await api.dispatch(method, args)
    if (!reply.ok) throw new Error(reply.message)
    return reply.value as T
  }
  return { store, dest, call, onFound }
}

test('scans the whole account when nothing is chosen, then answers from memory', async () => {
  const { call, onFound } = setUp()
  expect(await call<ScanSummary>('scan.start', 'a1', [])).toEqual({ files: 3, folders: 1, bytes: 915, unknownSizes: 0, unreadable: 0 })
  expect(onFound).toHaveBeenCalledWith(4)
  expect((await call<ScanRow[]>('scan.inside', 'a1', ''))[0]).toMatchObject({ id: 'Top', bytes: 915, files: 3 })
  expect((await call<FilePage>('scan.files', 'a1', all, 0)).rows.map((r) => r.entry.name)).toEqual(['=big.zip', 'a.txt', 'notes.tmp'])
  expect(await call('scan.types', 'a1')).toHaveLength(3)
  expect(await call('scan.duplicates', 'a1', 0)).toMatchObject({ total: 0 })
  expect(await call<ScanTotal>('scan.total', 'a1', ['Top'], { patterns: ['*.tmp'], types: [] })).toMatchObject({ files: 2, bytes: 910 })
})

test('a scan answers only for its own account, and not once it is discarded', async () => {
  const { call } = setUp()
  await call('scan.start', 'a1', [])
  await expect(call('scan.types', 'a2')).rejects.toThrow('Scan this account first.')
  await call('scan.discard')
  await expect(call('scan.types', 'a1')).rejects.toThrow('Scan this account first.')
})

test('removing an account discards its scan', async () => {
  const { call } = setUp()
  await call('scan.start', 'a1', [])
  await call('accounts.remove', 'a1', false)
  await expect(call('scan.types', 'a1')).rejects.toThrow('Scan this account first.')
})

test('a canceled scan keeps nothing', async () => {
  const provider = { ...treeProvider({}), roots: async () => [top], list: (_c: unknown, _f: unknown, signal?: AbortSignal) => new Promise<never>((_done, no) => { signal!.addEventListener('abort', () => { no(new Error('aborted')) }) }) }
  const { call } = setUp({ providers: { drive: provider, dropbox: provider } })
  const scanning = call('scan.start', 'a1', [])
  setTimeout(() => void call('plan.cancel'), 30)
  await expect(scanning).rejects.toThrow('Canceled.')
  await expect(call('scan.types', 'a1')).rejects.toThrow('Scan this account first.')
})

test('refuses to scan items from a different account', async () => {
  await expect(setUp().call('scan.start', 'a2', [{ entry: top, parents: [] }])).rejects.toThrow('different account')
})

test('exports the scan as a CSV file that is safe to open in Excel', async () => {
  const { call, dest } = setUp()
  await call('scan.start', 'a1', [])
  expect(await call('scan.exportCsv', 'a1')).toBe(true)
  const name = `a1 scan ${new Date().toISOString().slice(0, 10)}.csv`
  const lines = readFileSync(join(dest, name), 'utf8').split('\r\n')
  expect(lines[0]).toBe('\ufeffPath,Type,Size in bytes,Modified,Link')
  expect(lines[1]).toBe('Top/=big.zip,.zip,900,2026-01-02T03:04:05.000Z,')
  expect(lines).toHaveLength(5)
})

test('says how much space a chosen folder has, and nothing about other folders', async () => {
  const { call, dest } = setUp()
  await expect(call('plan.freeBytes', dest)).rejects.toThrow('Choose the destination folder again.')
  await call('plan.chooseFolder')
  expect(await call<number>('plan.freeBytes', dest)).toBeGreaterThan(0)
})

test('left-out files are planned as skipped, and Copy again leaves them out too', async () => {
  const { call, store, dest } = setUp()
  await call('plan.chooseFolder')
  const plan = await call<{ transferId: string; summary: PlanSummary }>('plan.create', {
    accountId: 'a1', selection: [{ entry: top, parents: [] }], folder: dest, newFolder: false, formats: { office: true, pdf: true }, leaveOut: { patterns: ['*.TMP'], types: ['.zip'] }
  })
  expect(plan.summary).toMatchObject({ files: 1, leftOut: 2, knownBytes: 10, toCopy: 2, unchanged: 0 })
  const items = store.transfers.items(plan.transferId, { offset: 0, limit: 10, state: 'skipped' })
  expect(items.map((i) => [i.sourcePath, i.notes])).toEqual([['Top/=big.zip', ['Left out by your filter']], ['Top/notes.tmp', ['Left out by your filter']]])
  expect(summary(store, plan.transferId)).toMatchObject({ leftOut: 2 })
  await exportCsv(store, plan.transferId, join(dest, 'r.csv'))
  expect(readFileSync(join(dest, 'r.csv'), 'utf8')).toContain('Top/notes.tmp,,Left out,,Left out by your filter,')
  store.transfers.setState(plan.transferId, 'finished', null)
  expect((await call<{ summary: PlanSummary }>('transfers.copyAgain', plan.transferId)).summary).toMatchObject({ leftOut: 2 })
})

test('a copy saved before filters existed still works', async () => {
  const { store, call, dest } = setUp()
  store.transfers.create(transfer({ id: 'old', state: 'finished', destRoot: dest, selection: [{ entry: top, parents: [] }] }), [])
  expect((await call<{ summary: PlanSummary }>('transfers.copyAgain', 'old')).summary).toMatchObject({ files: 3, leftOut: 0 })
})

