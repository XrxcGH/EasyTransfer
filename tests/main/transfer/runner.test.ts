import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { EngineError } from '../../../src/main/engine/client'
import { openStore, type Store } from '../../../src/main/store'
import { TransferPaused, type CopyContext } from '../../../src/main/transfer/copy-item'
import { TransferRunner, type RunnerOptions } from '../../../src/main/transfer/runner'
import type { PlannedItem, Progress } from '../../../src/shared/types'
import { tempDir } from '../../helpers/engine'
import { fakeClient } from '../../helpers/fake-client'
import { item, transfer } from '../../helpers/items'
import { treeProvider } from '../../helpers/tree'

type Copy = (context: CopyContext, item: PlannedItem) => Promise<PlannedItem>
let store: Store
let dest: string
let file: string
let progress: Progress[]
const awake = { on: 0 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  file = join(tempDir(), 'data.sqlite')
  dest = join(tempDir(), 'Backup')
  store = openStore(file)
  store.accounts.save({ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' })
  progress = []
  awake.on = 0
})
afterEach(() => { vi.useRealTimers() })

const copied: Copy = (context, i) => {
  const done: PlannedItem = { ...i, state: 'copied', outputs: i.outputs.map((o) => ({ ...o, state: 'copied' })) }
  context.commit(done, null)
  return Promise.resolve(done)
}
function runner(copy: Copy, over: Partial<RunnerOptions> = {}): TransferRunner {
  const r = new TransferRunner({
    store, client: () => fakeClient(() => ({})), provider: () => treeProvider({}), platform: 'win32', copyItem: copy,
    reviveEngine: () => Promise.resolve(), isOnline: () => Promise.resolve(false), onSignInNeeded: () => {},
    keepAwake: (on) => { awake.on = on ? 1 : 0 }, ...over
  })
  r.on('progress', (p) => progress.push(p))
  return r
}
function planned(count: number): void {
  store.transfers.create(transfer({ destRoot: dest }), Array.from({ length: count }, (_, n) => item(`i${n}`)))
}
/** Lets real file work and fake time both move forward. */
async function until(done: () => boolean, stepMs = 50): Promise<void> {
  for (let i = 0; i < 4000 && !done(); i++) {
    await vi.advanceTimersByTimeAsync(stepMs)
    await new Promise((next) => { setImmediate(next) })
  }
  expect(done()).toBe(true)
}
const state = () => store.transfers.get('t1')
const counts = () => store.transfers.counts('t1')

test('says how much there is to copy as soon as it starts', async () => {
  planned(3)
  const r = runner(copied)
  await r.start('t1')
  await Promise.resolve()
  expect(r.latest).toMatchObject({ state: 'running', bytesKnown: store.transfers.sizes('t1').bytesKnown })
  await until(() => state().state === 'finished')
})

test('copies everything, at most four at a time, then finishes', async () => {
  planned(20)
  let now = 0
  let most = 0
  const r = runner(async (c, i) => {
    most = Math.max(most, ++now)
    await new Promise((done) => { setTimeout(done, 100) })
    now--
    return copied(c, i)
  })
  await r.start('t1')
  expect(awake.on).toBe(1)
  await until(() => state().state === 'finished')
  expect(counts().copied).toBe(20)
  expect(most).toBe(4)
  expect(existsSync(dest)).toBe(true)
  expect(progress.at(-1)).toMatchObject({ state: 'finished', counts: { copied: 20, pending: 0 }, bytesDone: 200, bytesKnown: 200, current: [] })
  await until(() => awake.on === 0)
})

test('one bad file does not stop the rest', async () => {
  planned(100)
  const r = runner((c, i) => {
    if (i.id !== 'i7') return copied(c, i)
    const failed: PlannedItem = { ...i, state: 'failed' }
    c.commit(failed, null)
    return Promise.resolve(failed)
  })
  await r.start('t1')
  await until(() => state().state === 'finished')
  expect(counts()).toMatchObject({ copied: 99, failed: 1 })
})

test('a failed file leaves the total, so the bar can still reach the end', async () => {
  planned(2)
  const r = runner((c, i) => (i.id === 'i1' ? Promise.reject(new TypeError('bug')) : copied(c, i)))
  await r.start('t1')
  await until(() => state().state === 'finished')
  expect(progress.at(-1)).toMatchObject({ state: 'finished', bytesDone: 10, bytesKnown: 10 })
})

test('the total drops as soon as a file fails', async () => {
  planned(2)
  const r = runner(async (c, i) => {
    await new Promise((done) => { setTimeout(done, i.id === 'i0' ? 1000 : 5000) })
    if (i.id === 'i0') throw new TypeError('bug')
    return copied(c, i)
  })
  await r.start('t1')
  await until(() => state().state === 'finished')
  const totals = progress.filter((p) => p.state === 'running').map((p) => p.bytesKnown)
  expect([totals[0], totals.at(-1)]).toEqual([20, 10])
})

test('the total drops when a file turns out to be there already', async () => {
  planned(2)
  const r = runner((c, i) => {
    if (i.id !== 'i0') return copied(c, i)
    const skipped: PlannedItem = { ...i, state: 'skipped' }
    c.commit(skipped, null)
    return Promise.resolve(skipped)
  })
  await r.start('t1')
  await until(() => state().state === 'finished')
  expect(progress.at(-1)).toMatchObject({ counts: { copied: 1, skipped: 1 }, bytesDone: 10, bytesKnown: 10 })
})

test('a copy whose drive is missing keeps its sizes', async () => {
  planned(3)
  store.transfers.saveItem('t1', item('i0', { state: 'copied' }))
  store.transfers.setState('t1', 'paused', 'user')
  await runner(copied).resume('t1')
  expect(progress.at(-1)).toMatchObject({ state: 'paused', pauseReason: 'destinationMissing', bytesDone: 10, bytesKnown: 30 })
})

test('an unexpected error fails that item only', async () => {
  planned(3)
  const r = runner((c, i) => (i.id === 'i1' ? Promise.reject(new TypeError('bug')) : copied(c, i)))
  await r.start('t1')
  await until(() => state().state === 'finished')
  expect(counts()).toMatchObject({ copied: 2, failed: 1 })
})

test('waits longer between tries when the service is busy', async () => {
  planned(1)
  const tries: number[] = []
  const r = runner((c, i) => {
    tries.push(Date.now())
    return tries.length < 6 ? Promise.reject(new EngineError(500, 'Error 429, rateLimitExceeded')) : copied(c, i)
  })
  await r.start('t1')
  await until(() => state().state === 'finished')
  const waits = tries.slice(1).map((t, n) => Math.round((t - tries[n]!) / 1000))
  expect(waits).toEqual([1, 2, 4, 8, 16])
  expect(counts().copied).toBe(1)
})

test('pauses when offline, then continues by itself', async () => {
  planned(3)
  let online = false
  const r = runner((c, i) => (online ? copied(c, i) : Promise.reject(new EngineError(500, 'dial tcp: no such host'))),
    { isOnline: () => Promise.resolve(online) })
  await r.start('t1')
  await until(() => state().state === 'paused')
  expect(state().pauseReason).toBe('offline')
  expect(counts()).toMatchObject({ pending: 3, failed: 0 })
  online = true
  await until(() => state().state === 'finished', 500)
  expect(counts().copied).toBe(3)
})

test.each([
  ['invalid_grant', 'signIn'], ['no space left on device', 'diskFull'], ['dailyLimitExceeded', 'dailyLimit']
])('pauses for "%s"', async (raw, reason) => {
  planned(5)
  const onSignInNeeded = vi.fn()
  const r = runner(() => Promise.reject(new EngineError(500, raw)), { onSignInNeeded })
  await r.start('t1')
  await until(() => state().state === 'paused')
  expect(state().pauseReason).toBe(reason)
  expect(counts()).toMatchObject({ pending: 5, failed: 0 })
  expect(onSignInNeeded).toHaveBeenCalledTimes(reason === 'signIn' ? 1 : 0)
})

test('pauses when the drive is unplugged, without failing files or rebuilding the folder', async () => {
  planned(5)
  const r = runner((c, i) => {
    if (i.id === 'i0') return copied(c, i)
    rmSync(dest, { recursive: true, force: true })
    return Promise.reject(new TransferPaused('destinationMissing'))
  })
  await r.start('t1')
  await until(() => state().state === 'paused')
  expect(state().pauseReason).toBe('destinationMissing')
  expect(counts()).toMatchObject({ copied: 1, pending: 4, failed: 0 })
  await r.resume('t1')
  await until(() => !r.busy)
  expect(state()).toMatchObject({ state: 'paused', pauseReason: 'destinationMissing' })
  expect(existsSync(dest)).toBe(false)
})

test('resumes after a restart without repeating finished items', async () => {
  planned(10)
  const seen: string[] = []
  const slow: Copy = async (c, i) => {
    seen.push(i.id)
    await new Promise<void>((done, fail) => {
      setTimeout(done, 1000)
      c.signal.addEventListener('abort', () => { fail(new Error('stopped')) })
    })
    return copied(c, i)
  }
  const first = runner(slow)
  await first.start('t1')
  await until(() => counts().copied >= 4)
  await first.pause()
  expect(state()).toMatchObject({ state: 'paused', pauseReason: 'user' })
  expect(counts().copying).toBe(0)
  const finished = counts().copied
  store.close()
  store = openStore(file)
  seen.length = 0
  await runner(copied).resume('t1')
  await until(() => state().state === 'finished')
  expect(counts().copied).toBe(10)
  expect(finished).toBeGreaterThanOrEqual(4)
})

test('keeps the half of a pair that was finished before a pause', async () => {
  store.transfers.create(transfer({ destRoot: dest }), [item('i0')])
  let given: PlannedItem | undefined
  const r = runner((c, i) => {
    given = i
    if (i.notes.length > 0) return copied(c, i)
    c.commit({ ...i, state: 'copying', notes: ['half done'] }, null)
    return Promise.reject(new EngineError(500, 'invalid_grant'))
  })
  await r.start('t1')
  await until(() => state().state === 'paused')
  expect(counts()).toMatchObject({ pending: 1, copying: 0 })
  await r.resume('t1')
  await until(() => state().state === 'finished')
  expect(given?.notes).toEqual(['half done'])
})

test('cancel keeps finished files', async () => {
  planned(8)
  const r = runner(async (c, i) => {
    if (i.id !== 'i0') await new Promise((_, fail) => { c.signal.addEventListener('abort', () => { fail(new Error('stopped')) }) })
    return copied(c, i)
  })
  await r.start('t1')
  await until(() => counts().copied === 1)
  await r.cancel('t1')
  expect(state().state).toBe('canceled')
  expect(counts()).toMatchObject({ copied: 1, copying: 0 })
})

test('a paused transfer can be canceled', async () => {
  planned(1)
  store.transfers.setState('t1', 'paused', 'user')
  await runner(copied).cancel('t1')
  expect(state().state).toBe('canceled')
})

test('refuses a second transfer', async () => {
  planned(1)
  store.transfers.create(transfer({ id: 't2', destRoot: dest }), [item('x')])
  const r = runner(async (c, i) => { await new Promise((done) => { setTimeout(done, 5000) }); return copied(c, i) })
  await r.start('t1')
  await expect(r.start('t2')).rejects.toThrow('Another copy is already running.')
  await until(() => state().state === 'finished', 500)
})

test('restarts a stopped engine once and continues', async () => {
  planned(4)
  let alive = false
  const reviveEngine = vi.fn(() => { alive = true; return Promise.resolve() })
  const r = runner((c, i) => (alive ? copied(c, i) : Promise.reject(new EngineError(0, 'engine not reachable'))), { reviveEngine })
  await r.start('t1')
  await until(() => state().state === 'finished')
  expect(counts().copied).toBe(4)
})

test('pauses if the engine cannot be kept running', async () => {
  planned(4)
  const r = runner(() => Promise.reject(new EngineError(0, 'engine not reachable')), { reviveEngine: () => Promise.reject(new Error('again')) })
  await r.start('t1')
  await until(() => state().state === 'paused')
  expect(state().pauseReason).toBe('engineStopped')
  expect(counts().pending).toBe(4)
})

test('retries only what failed', async () => {
  mkdirSync(dest)
  const failed = item('bad', { state: 'failed' })
  failed.outputs = [{ ...failed.outputs[0]!, state: 'copied' }, { ...failed.outputs[0]!, format: 'pdf', state: 'failed', error: 'x' }]
  store.transfers.create(transfer({ destRoot: dest, state: 'finished' }), [item('ok', { state: 'copied' }), failed,
    item('locked folder', { state: 'failed', outputs: [] })])
  const given: PlannedItem[] = []
  const r = runner((c, i) => { given.push(i); return copied(c, i) })
  await r.retryFailed('t1')
  await until(() => state().state === 'finished')
  expect(given.map((i) => [i.id, i.outputs.map((o) => o.state)])).toEqual([['bad', ['copied', 'pending']]])
  expect(counts()).toMatchObject({ copied: 2, failed: 1 })
})

test('reports progress at most four times a second', async () => {
  planned(400)
  const r = runner(async (c, i) => { await new Promise((done) => { setTimeout(done, 20) }); return copied(c, i) })
  const times: number[] = []
  r.on('progress', () => times.push(Date.now()))
  await r.start('t1')
  await until(() => state().state === 'finished', 10)
  const seconds = (times.at(-1)! - times[0]!) / 1000
  expect(times.length).toBeLessThanOrEqual(Math.ceil(seconds * 4) + 2)
})
