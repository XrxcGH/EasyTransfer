import { access, mkdir } from 'node:fs/promises'
import { z } from 'zod'
import type { Account, PauseReason, PlannedItem, Progress, Transfer, TransferState } from '../../shared/types'
import { EngineError, type EngineClient } from '../engine/client'
import type { Platform } from '../planner/names'
import type { Provider } from '../providers'
import type { Store } from '../store'
import { rawText, UserError } from '../user-error'
import { copyItem, progressGroup, TransferPaused } from './copy-item'
import { classify, friendlyMessage } from './errors'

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
const WAITS_MS = [1000, 2000, 4000, 8000, 16_000]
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
  bytesDone: number
  bytesKnown: number
  samples: { at: number; bytes: number }[]
  done: Promise<void>
}

const sizeOf = (item: PlannedItem): number => (item.state === 'skipped' ? 0 : item.entry.size ?? 0)

export class TransferRunner {
  private active: Active | null = null
  private starting = false
  private readonly listeners = new Set<(p: Progress) => void>()
  private last: Progress | null = null
  private onlineTimer: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: RunnerOptions) {}

  get busy(): boolean { return this.active !== null || this.starting }
  /** The latest progress, for a screen that opens mid-copy. */
  get latest(): Progress | null { return this.last }

  on(_event: 'progress', listener: (p: Progress) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async start(id: string): Promise<void> {
    if (this.busy) throw new UserError('Another copy is already running.')
    this.starting = true
    try {
      this.stopWaitingForInternet()
      const { store } = this.options
      const transfer = store.transfers.get(id)
      const account = store.accounts.list().find((a) => a.id === transfer.accountId)
      if (!account) throw new UserError('The account for this copy is no longer connected.')
      if (transfer.state === 'planned') await mkdir(transfer.destRoot, { recursive: true })
      else if (!(await access(transfer.destRoot).then(() => true, () => false))) {
        this.settle(id, 'paused', 'destinationMissing')
        return
      }
      store.transfers.setState(id, 'running', null)
      const active: Active = {
        id, tag: id.slice(0, 8), account, provider: this.options.provider(account), transfer, stop: new AbortController(), ending: null,
        inFlight: new Map(), ...this.sizes(id), samples: [], done: Promise.resolve()
      }
      this.active = active
      this.options.keepAwake(true)
      active.done = this.run(active)
    } finally {
      this.starting = false
    }
  }

  resume(id: string): Promise<void> { return this.start(id) }

  async pause(): Promise<void> {
    this.stopWaitingForInternet()
    const { active } = this
    if (!active) return
    this.end(active, 'paused', 'user')
    await active.done
  }

  async cancel(id: string): Promise<void> {
    this.stopWaitingForInternet()
    const { active } = this
    if (active?.id === id) {
      this.end(active, 'cancelled', null)
      await active.done
    } else if (['planned', 'paused'].includes(this.options.store.transfers.get(id).state)) {
      this.settle(id, 'cancelled', null)
    }
  }

  async retryFailed(id: string): Promise<void> {
    if (this.busy) throw new UserError('Another copy is already running.')
    const { transfers, together } = this.options.store
    together(() => {
      const failed = transfers.items(id, { offset: 0, limit: Number.MAX_SAFE_INTEGER, state: 'failed' })
      for (const item of failed) {
        if (item.outputs.length === 0) continue // a folder that couldn't be opened has to be scanned again
        transfers.saveItem(id, {
          ...item, state: 'pending', details: [],
          outputs: item.outputs.map((o) => (o.state === 'failed' ? { ...o, state: 'pending', error: null } : o))
        })
      }
    })
    await this.start(id)
  }

  private sizes(id: string): { bytesDone: number; bytesKnown: number } {
    let [bytesDone, bytesKnown] = [0, 0]
    for (let offset = 0; ; offset += 5000) {
      const page = this.options.store.transfers.items(id, { offset, limit: 5000 })
      for (const item of page) {
        bytesKnown += sizeOf(item)
        if (item.state === 'copied') bytesDone += sizeOf(item)
      }
      if (page.length < 5000) return { bytesDone, bytesKnown }
    }
  }

  private end(active: Active, state: TransferState, reason: PauseReason | null): void {
    // Cancelling wins over a pause that is already under way.
    if (!active.ending || state === 'cancelled') active.ending = { state, reason }
    active.stop.abort()
  }

  private async run(active: Active): Promise<void> {
    const { store } = this.options
    const reporter = setInterval(() => void this.report(active), REPORT_MS)
    const queue = store.transfers.pending(active.id)[Symbol.iterator]()
    const worker = async (): Promise<void> => {
      while (!active.stop.signal.aborted) {
        const next = queue.next()
        if (next.done) return
        await this.process(active, next.value)
      }
    }
    try {
      await Promise.all(Array.from({ length: AT_ONCE }, worker))
    } catch (e) {
      console.error('Transfer stopped:', rawText(e))
      this.end(active, 'paused', 'engineStopped')
    }
    clearInterval(reporter)
    this.active = null
    this.options.keepAwake(false)
    const { state, reason } = active.ending ?? { state: 'finished' as const, reason: null }
    this.settle(active.id, state, reason, active)
    if (reason === 'signIn') this.options.onSignInNeeded(active.account.id)
    if (reason === 'offline') this.waitForInternet(active.id)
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
          if (done.state === 'copied') active.bytesDone += sizeOf(done)
          return
        } catch (e) {
          if (signal.aborted) break
          if (e instanceof TransferPaused) { this.end(active, 'paused', e.reason); break }
          const verdict = classify(e)
          if (verdict.kind === 'pause') { this.end(active, 'paused', verdict.reason); break }
          if (e instanceof EngineError && e.status === 0) {
            try { await this.options.reviveEngine() } catch { this.end(active, 'paused', 'engineStopped'); break }
          }
          const wait = WAITS_MS[attempt]
          if (verdict.kind === 'item' || (wait === undefined && !verdict.network)) {
            latest = { ...latest, state: 'failed', notes: [...latest.notes, friendlyMessage(e)], details: [rawText(e)] }
            store.transfers.saveItem(active.id, latest)
            return
          }
          if (wait === undefined) { this.end(active, 'paused', 'offline'); break }
          await new Promise<void>((next) => {
            const timer = setTimeout(next, wait)
            signal.addEventListener('abort', () => { clearTimeout(timer); next() }, { once: true })
          })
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
    this.options.store.transfers.setState(id, state, pauseReason)
    this.emit({
      transferId: id, state, pauseReason, counts: this.options.store.transfers.counts(id),
      bytesDone: active?.bytesDone ?? 0, bytesKnown: active?.bytesKnown ?? 0, bytesPerSecond: 0, current: []
    })
  }

  private emit(progress: Progress): void {
    this.last = progress
    for (const listener of this.listeners) listener(progress)
  }

  private waitForInternet(id: string): void {
    this.onlineTimer = setTimeout(() => {
      void this.options.isOnline().catch(() => false).then((online) => {
        if (this.onlineTimer === null || this.busy) return
        if (online) this.start(id).catch(() => {}); else this.waitForInternet(id)
      })
    }, ONLINE_CHECK_MS)
  }

  private stopWaitingForInternet(): void {
    if (this.onlineTimer !== null) clearTimeout(this.onlineTimer)
    this.onlineTimer = null
  }
}
