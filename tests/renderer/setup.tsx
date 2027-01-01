import { cleanup, configure, render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { afterEach, vi } from 'vitest'
import type { CopyAgain } from '../../src/renderer/components/Waiting'
import type { Api, HistoryRow, PlanResult, UpdateStatus } from '../../src/shared/ipc'
import type { ItemState, PlanSummary, Progress, ReportSummary } from '../../src/shared/types'

afterEach(cleanup)
Element.prototype.scrollIntoView = vi.fn() // jsdom has no layout, so it leaves this out
configure({ asyncUtilTimeout: 5000 }) // the first screen can take over a second on a slow machine

export const counts = (over: Partial<Record<ItemState, number>> = {}): Record<ItemState, number> =>
  ({ pending: 0, copying: 0, copied: 0, skipped: 0, unsupported: 0, failed: 0, ...over })
export const planSummary = (over: Partial<PlanSummary> = {}): PlanSummary => ({
  files: 3, folders: 1, knownBytes: 5_000_000, unknownSizes: 0, freeBytes: 9e9, toCopy: 4, leftOut: 0, unchanged: 0, converted: 0, renamed: 0,
  unsupported: 0, unreadable: 0, unrecordedFilesPresent: false, ...over
})
export const planResult = (over: Partial<PlanSummary> = {}): PlanResult => ({ transferId: 't1', destRoot: 'D:/Backups/Team files 2026', summary: planSummary(over) })
export const progress = (over: Partial<Progress> = {}): Progress => ({
  transferId: 't1', state: 'running', pauseReason: null, counts: counts({ copied: 1, pending: 3 }), bytesDone: 1e6, bytesKnown: 4e6,
  bytesPerSecond: 5e5, current: ['Top/a.txt'], ...over
})
export const report = (over: Partial<ReportSummary> = {}): ReportSummary => ({
  counts: counts({ copied: 4 }), converted: 0, renamed: 0, bytes: 5e6, leftOut: 0, checks: { verified: 4, sizeMatched: 0, exported: 0 }, ...over
})
export const again = (over: Partial<CopyAgain> = {}): CopyAgain => ({ id: null, busy: false, found: 0, problem: null, start: () => {}, clear: () => {}, ...over })
export const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: 't1', accountId: 'a1', accountLabel: 'Team files', destRoot: 'D:/Backups/Team files 2026', createdAt: '2026-12-27T10:00:00.000Z', state: 'finished', pauseReason: null,
  counts: counts({ copied: 4 }), ...over
})

export const updateStatus = (over: Partial<UpdateStatus> = {}): UpdateStatus =>
  ({ supported: true, automatic: true, manual: false, state: 'idle', version: null, ...over })

/** An Api whose calls succeed with empty answers unless a test says otherwise. */
export function fakeApi() {
  const never = (): (() => void) => () => {}
  const listeners = new Set<(p: Progress) => void>()
  const updateListeners = new Set<(s: UpdateStatus) => void>()
  const api = {
    accounts: {
      services: vi.fn(async () => [{ id: 'drive', name: 'Google Drive', registered: true }, { id: 'dropbox', name: 'Dropbox', registered: false }]),
      list: vi.fn(async () => [{ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' }]),
      connect: vi.fn(), cancelConnect: vi.fn(async () => {}), reconnect: vi.fn(async () => ({ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' })), paused: vi.fn(async () => 0), remove: vi.fn(async () => {})
    },
    browse: { roots: vi.fn(async () => []), list: vi.fn(async () => []), size: vi.fn(async () => null) },
    scan: {
      start: vi.fn(async () => ({ files: 0, folders: 0, bytes: 0, unknownSizes: 0, unreadable: 0 })), discard: vi.fn(async () => {}), inside: vi.fn(async () => []),
      files: vi.fn(async () => ({ rows: [], total: 0, bytes: 0 })), types: vi.fn(async () => []), duplicates: vi.fn(async () => ({ groups: [], total: 0, spare: 0 })),
      sameFiles: vi.fn(async () => []), total: vi.fn(async () => ({ files: 0, bytes: 0, unknownSizes: 0, missing: 0 })), exportCsv: vi.fn(async () => true)
    },
    plan: { chooseFolder: vi.fn(async () => 'D:/Backups'), freeBytes: vi.fn(async () => 9e9), create: vi.fn(async () => planResult()), cancel: vi.fn(async () => {}), onFound: vi.fn(never) },
    transfers: {
      start: vi.fn(async () => {}), pause: vi.fn(async () => {}), resume: vi.fn(async () => {}), cancel: vi.fn(async () => {}), retryFailed: vi.fn(async () => {}),
      copyAgain: vi.fn(async () => planResult()), history: vi.fn(async () => [row()]), report: vi.fn(async () => report()), items: vi.fn(async () => []),
      exportCsv: vi.fn(async () => true), openFolder: vi.fn(async () => {}), current: vi.fn(async () => null as Progress | null), sizes: vi.fn(async () => ({ bytesDone: 0, bytesKnown: 0 })),
      onProgress: vi.fn((callback: (p: Progress) => void) => { listeners.add(callback); return () => { listeners.delete(callback) } })
    },
    updates: {
      status: vi.fn(async () => updateStatus()), check: vi.fn(async () => {}), get: vi.fn(async () => {}), setAutomatic: vi.fn(async () => {}),
      onChange: vi.fn((callback: (s: UpdateStatus) => void) => { updateListeners.add(callback); return () => { updateListeners.delete(callback) } })
    },
    openLink: vi.fn(async () => {}), setMode: vi.fn(async () => {})
  }
  return Object.assign(api as unknown as { [K in keyof typeof api]: (typeof api)[K] } & Api, {
    send: (p: Progress) => { for (const listener of listeners) listener(p) },
    sendUpdate: (s: UpdateStatus) => { for (const listener of updateListeners) listener(s) }
  })
}
export function show(ui: ReactElement) {
  return { user: userEvent.setup(), ...render(ui) }
}
