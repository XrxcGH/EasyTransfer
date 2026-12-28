import { access, mkdir } from 'node:fs/promises'
import { setImmediate as breathe } from 'node:timers/promises'
import { z } from 'zod'
import type { Account, PauseReason, PlannedItem, Progress, Transfer, TransferState } from '../../shared/types'
import { EngineError, type EngineClient } from '../engine/client'
import type { Platform } from '../planner/names'
import type { Provider } from '../providers'
import type { Store } from '../store'
import { rawText, UserError } from '../user-error'
import { copyItem, progressGroup, TransferPaused } from './copy-item'
import { classify, friendlyMessage } from './errors'
import { foldersOf, removeLeftovers } from './leftovers'
import { wait, WAITS_MS } from './waits'

export interface RunnerOptions {
  store: Store
  client(): EngineClient
  provider(account: Account): Provider
  platform: Platform
  copyItem?: typeof copyItem
  reviveEngine(): Promise<void>
  isOnline(): Promise<boolean>
  onSignInNeeded(accountId: string): void
  keepAwake(on: boolean): void
}

const AT_ONCE = 4
const REPORT_MS = 500
const ONLINE_CHECK_MS = 10_000
const SPEED_WINDOW_MS = 10_000

interface Active {
  id: string
  tag: string
  account: Account
  provider: Provider
  transfer: Transfer
  stop: AbortController
  /** Set when something asks the transfer to stop early. */
  ending: { state: TransferState; reason: PauseReason | null } | null
  inFlight: Map<string, PlannedItem>
  /** Folders where the engine was writing when it stopped. */
  cutOff: Set<string>
  /** False until temporary files from an earlier crash are gone. */
  cleaned: boolean
  bytesDone: number
  bytesKnown: number
  samples: { at: number; bytes: number }[]
  done: Promise<void>
}

/** Tells one transfer's temporary files from another's. */
const tagOf = (id: string): string => id.slice(0, 8)
const sizeOf = (item: PlannedItem): number => (item.state === 'skipped' ? 0 : item.entry.size ?? 0)

export class TransferRunner {
  private active: Active | null = null
  /** Set while a copy is being checked before it starts. Pausing or canceling it then fills in the ending. */
  private starting: { id: string; ending: Active['ending']; done: Promise<void> } | null = null
  private closing = false
  private readonly listeners = new Set<(p: Progress) => void>()
  private last: Progress | null = null
  private onlineTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: RunnerOptions) {}

  get busy(): boolean { return this.active !== null || this.starting !== null }
  /** The latest progress, for a screen that opens mid-copy. */
  get latest(): Progress | null { return this.last }

  on(_event: 'progress', listener: (p: Progress) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async start(id: string): Promise<void> {
    if (this.busy) throw new UserError('Another copy is already running.')
    this.stopWaitingForInternet()
    const { promise, resolve } = Promise.withResolvers<void>()
    const starting = this.starting = { id, ending: null, done: promise } as NonNullable<TransferRunner['starting']>
    try {
      const { store } = this.options
      const transfer = store.transfers.get(id)
      const account = this.accountFor(transfer)
      if (transfer.state === 'planned') await mkdir(transfer.destRoot, { recursive: true })
      else if (!(await access(transfer.destRoot).then(() => true, () => false))) {
        this.settle(id, 'paused', 'destinationMissing')
        return
      }
      if (starting.ending) {
        this.settle(id, starting.ending.state, starting.ending.reason)
        return
      }
      store.transfers.setState(id, 'running', null)
      const active: Active = {
        id, tag: tagOf(id), account, provider: this.options.provider(account), transfer, stop: new AbortController(), ending: null,
        inFlight: new Map(), cutOff: new Set(), cleaned: transfer.state === 'planned', ...store.transfers.sizes(id), samples: [], done: Promise.resolve()
      }
      this.active = active
      this.options.keepAwake(true)
      active.done = this.run(active)
    } finally {
      this.starting = null
      resolve()
      this.resumeWhenOnline()
    }
  }

  private accountFor(transfer: Transfer): Account {
    const account = this.options.store.accounts.list().find((a) => a.id === transfer.accountId)
    if (!account) throw new UserError('The account for this copy is no longer connected.')
    return account
  }

  /** Carries on with a copy that is waiting for the internet, unless something else is running. */
  resumeWhenOnline(): void {
    if (this.busy || this.closing || this.onlineTimer !== null) return
    const { store } = this.options
    const connected = new Set(store.accounts.list().map((a) => a.id))
    const waiting = store.transfers.list().find((t) => t.state === 'paused' && t.pauseReason === 'offline' && connected.has(t.accountId))
    if (waiting) this.waitForInternet(waiting.id)
  }

  /** Pauses for good, because the app is closing. */
  async close(): Promise<void> {
    this.closing = true
    await this.pause()
  }

  resume(id: string): Promise<void> { return this.start(id) }

  async pause(): Promise<void> {
    this.stopWaitingForInternet()
    const { starting } = this
    if (starting) {
      starting.ending ??= { state: 'paused', reason: 'user' }
      await starting.done
    }
    const { active } = this
    if (!active) { this.resumeWhenOnline(); return }
    this.end(active, 'paused', 'user')
    await active.done
  }

  async cancel(id: string): Promise<void> {
    this.stopWaitingForInternet()
    const { starting } = this
    if (starting?.id === id) {
      starting.ending = { state: 'canceled', reason: null }
      await starting.done
    }
    const { active } = this
    if (active?.id === id) {
      this.end(active, 'canceled', null)
      await active.done
      if (!active.cleaned) await this.cleanUp(active.transfer)
      return
    }
    const transfer = this.options.store.transfers.get(id)
    if (transfer.state === 'planned' || transfer.state === 'paused') this.settle(id, 'canceled', null)
    if (['planned', 'paused'].includes(transfer.state) || starting?.id === id) await this.cleanUp(transfer)
    this.resumeWhenOnline()
  }

  async retryFailed(id: string): Promise<void> {
    if (this.busy) throw new UserError('Another copy is already running.')
    const { transfers, together } = this.options.store
    this.accountFor(transfers.get(id)) // before anything changes, so that the reasons aren't lost
    // A folder that couldn't be opened has nothing planned, so it has to be scanned again.
    const failed = transfers.items(id, { offset: 0, limit: Number.MAX_SAFE_INTEGER, state: 'failed' }).filter((i) => i.outputs.length > 0)
    if (failed.length === 0) throw new UserError("Folders that couldn't be opened have to be looked through again. Use Copy again.")
    together(() => {
      for (const item of failed) {
        transfers.saveItem(id, {
          ...item, state: 'pending', details: [],
          outputs: item.outputs.map((o) => (o.state === 'failed' ? { ...o, state: 'pending', error: null } : o))
        })
      }
    })
    await this.start(id)
  }

  /** Removes the temporary files that a crash left behind. */
  private async cleanUp({ id, destRoot }: Transfer, signal?: AbortSignal): Promise<void> {
    const folders = new Set<string>()
    let seen = 0
    for (const item of this.options.store.transfers.pending(id)) {
      for (const folder of foldersOf(item)) folders.add(folder)
      if (++seen % 500 === 0) await breathe() // so that a long list doesn't hold up the window
      if (signal?.aborted) return
    }
    await removeLeftovers(destRoot, tagOf(id), folders, signal)
  }

  private end(active: Active, state: TransferState, reason: PauseReason | null): void {
    // Canceling wins over a pause that is already under way.
    if (!active.ending || state === 'canceled') active.ending = { state, reason }
    active.stop.abort()
  }

  private async run(active: Active): Promise<void> {
    const { store } = this.options
    void this.report(active) // so that the screen knows the size before anything is copied
    const reporter = setInterval(() => void this.report(active), REPORT_MS)
    const queue = store.transfers.pending(active.id)[Symbol.iterator]()
    const worker = async (): Promise<void> => {
      try {
        while (!active.stop.signal.aborted) {
          const next = queue.next()
          if (next.done) return
          await this.process(active, next.value)
        }
      } catch (e) {
        // Not caught further out, so that every worker has stopped before the transfer does.
        console.error('Transfer stopped:', rawText(e))
        const verdict = classify(e)
        this.end(active, 'paused', verdict.kind === 'pause' ? verdict.reason : 'engineStopped')
      }
    }
    if (!active.cleaned) {
      await this.cleanUp(active.transfer, active.stop.signal).catch((e: unknown) => { console.error('Could not clean up:', rawText(e)) })
      active.cleaned = !active.stop.signal.aborted
    }
    await Promise.all(Array.from({ length: AT_ONCE }, worker))
    await removeLeftovers(active.transfer.destRoot, active.tag, active.cutOff)
    clearInterval(reporter)
    this.active = null
    this.options.keepAwake(false)
    const { state, reason } = active.ending ?? { state: 'finished' as const, reason: null }
    try { this.settle(active.id, state, reason, active) } catch (e) { console.error('Could not save how the transfer ended:', rawText(e)) }
    if (reason === 'signIn') this.options.onSignInNeeded(active.account.id)
    this.resumeWhenOnline()
  }

  private async process(active: Active, planned: PlannedItem): Promise<void> {
    const { store, platform } = this.options
    const { signal } = active.stop
    const copy = this.options.copyItem ?? copyItem
    let latest = planned
    active.inFlight.set(planned.id, planned)
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const done = await copy({
            client: this.options.client(), provider: active.provider, destRoot: active.transfer.destRoot, tag: active.tag, platform, signal,
            commit: (item, record) => {
              latest = item
              store.together(() => {
                store.transfers.saveItem(active.id, item)
                if (record) store.records.save(active.transfer.destRoot, record)
              })
            }
          }, latest)
          latest = done
          if (done.state === 'copied') active.bytesDone += sizeOf(done); else active.bytesKnown -= sizeOf(planned)
          return
        } catch (e) {
          if (signal.aborted) break
          if (e instanceof TransferPaused) { this.end(active, 'paused', e.reason); break }
          const verdict = classify(e)
          if (verdict.kind === 'pause') { this.end(active, 'paused', verdict.reason); break }
          if (e instanceof EngineError && e.status === 0) {
            for (const folder of foldersOf(latest)) active.cutOff.add(folder)
            try { await this.options.reviveEngine() } catch { this.end(active, 'paused', 'engineStopped'); break }
          }
          const ms = WAITS_MS[attempt]
          if (verdict.kind === 'item' || (ms === undefined && !verdict.network)) {
            const error = friendlyMessage(e)
            latest = {
              ...latest, state: 'failed', details: [rawText(e)],
              outputs: latest.outputs.map((o) => (o.state === 'copied' || o.state === 'skipped' ? o : { ...o, state: 'failed', error }))
            }
            store.transfers.saveItem(active.id, latest)
            active.bytesKnown -= sizeOf(planned) // so that the bar can still reach the end
            return
          }
          if (ms === undefined) { this.end(active, 'paused', 'offline'); break }
          await wait(ms, signal)
          if (signal.aborted) break
        }
      }
      // Stopped part-way: keep finished outputs, and do the rest next time.
      store.transfers.saveItem(active.id, { ...latest, state: 'pending' })
    } finally {
      active.inFlight.delete(planned.id)
      this.options.client().call('core/stats-delete', { group: progressGroup(active.tag, planned.id) }, z.unknown()).catch(() => {})
    }
  }

  private async report(active: Active): Promise<void> {
    const groups = [...active.inFlight.keys()].map((id) => this.options.client().bytes(progressGroup(active.tag, id)).catch(() => 0))
    const moving = (await Promise.all(groups)).reduce((sum, n) => sum + n, 0)
    if (this.active !== active) return
    const at = Date.now()
    const bytes = active.bytesDone + moving
    active.samples = [...active.samples.filter((s) => at - s.at <= SPEED_WINDOW_MS), { at, bytes }]
    const first = active.samples[0]!
    const speed = at > first.at ? Math.max(0, (bytes - first.bytes) / ((at - first.at) / 1000)) : 0
    this.emit({
      transferId: active.id, state: 'running', pauseReason: null, counts: this.options.store.transfers.counts(active.id),
      bytesDone: Math.min(bytes, active.bytesKnown), bytesKnown: active.bytesKnown, bytesPerSecond: speed,
      current: [...active.inFlight.values()].map((i) => i.sourcePath)
    })
  }

  private settle(id: string, state: TransferState, pauseReason: PauseReason | null, active?: Active): void {
    const { transfers } = this.options.store
    // The screen has to hear that the copy stopped, even if that can't be saved.
    try { transfers.setState(id, state, pauseReason) } finally {
      const { bytesDone, bytesKnown } = active ?? transfers.sizes(id)
      this.emit({
        transferId: id, state, pauseReason, counts: transfers.counts(id),
        bytesDone, bytesKnown, bytesPerSecond: 0, current: []
      })
    }
  }

  private emit(progress: Progress): void {
    this.last = progress
    for (const listener of this.listeners) listener(progress)
  }

  private waitForInternet(id: string): void {
    this.onlineTimer = setTimeout(() => {
      void this.options.isOnline().catch(() => false).then((online) => {
        if (this.onlineTimer === null || this.busy) return
        this.onlineTimer = null
        if (online) this.start(id).catch(() => {}); else this.waitForInternet(id)
      })
    }, ONLINE_CHECK_MS)
  }

  private stopWaitingForInternet(): void {
    if (this.onlineTimer !== null) clearTimeout(this.onlineTimer)
    this.onlineTimer = null
  }
}
