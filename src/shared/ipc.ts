import type {
  Account, GoogleFormats, ItemState, PauseReason, PlannedItem, PlanSummary, Progress, ReportSummary, Selected, ServiceId, SourceEntry, TransferState
} from './types'

export type Theme = 'iris' | 'graphite'
export type Mode = 'dark' | 'light'

export interface ServiceInfo { id: ServiceId; name: string; registered: boolean }
export interface PlanRequest {
  accountId: string
  selection: Selected[]
  /** A folder picked with chooseFolder. */
  folder: string
  /** Make a new dated folder inside it, rather than copying straight into it. */
  newFolder: boolean
  formats: GoogleFormats
}
export interface PlanResult { transferId: string; destRoot: string; summary: PlanSummary }
export interface HistoryRow {
  id: string; accountId: string; accountLabel: string; destRoot: string; createdAt: string
  state: TransferState; pauseReason: PauseReason | null; counts: Record<ItemState, number>
}

export interface Api {
  accounts: {
    services(): Promise<ServiceInfo[]>
    list(): Promise<Account[]>
    connect(service: ServiceId, label: string): Promise<Account>
    cancelConnect(): Promise<void>
    reconnect(id: string): Promise<Account>
    /** How many paused copies would be left without this account. */
    paused(id: string): Promise<number>
    /** Refuses if paused copies need the account, unless they may be canceled. */
    remove(id: string, cancelPaused: boolean): Promise<void>
  }
  browse: {
    roots(accountId: string): Promise<SourceEntry[]>
    list(accountId: string, folder: SourceEntry): Promise<SourceEntry[]>
    size(accountId: string, folder: SourceEntry): Promise<number | null>
  }
  plan: {
    chooseFolder(): Promise<string | null>
    create(request: PlanRequest): Promise<PlanResult>
    cancel(): Promise<void>
    onFound(callback: (count: number) => void): () => void
  }
  transfers: {
    start(id: string): Promise<void>
    pause(): Promise<void>
    resume(id: string): Promise<void>
    cancel(id: string): Promise<void>
    retryFailed(id: string): Promise<void>
    copyAgain(id: string): Promise<PlanResult>
    history(): Promise<HistoryRow[]>
    report(id: string): Promise<ReportSummary>
    items(id: string, offset: number, state: ItemState | null): Promise<PlannedItem[]>
    /** False if the person closed the save window. */
    exportCsv(id: string): Promise<boolean>
    openFolder(id: string): Promise<void>
    current(): Promise<Progress | null>
    onProgress(callback: (progress: Progress) => void): () => void
  }
  openLink(url: string): Promise<void>
  /** Colors the window's own buttons to match. */
  setTheme(theme: Theme, mode: Mode): Promise<void>
}

/** Everything the window may ask for. The preload script exposes nothing else. */
export const METHODS = [
  'accounts.services', 'accounts.list', 'accounts.connect', 'accounts.cancelConnect', 'accounts.reconnect', 'accounts.paused', 'accounts.remove',
  'browse.roots', 'browse.list', 'browse.size', 'plan.chooseFolder', 'plan.create', 'plan.cancel',
  'transfers.start', 'transfers.pause', 'transfers.resume', 'transfers.cancel', 'transfers.retryFailed', 'transfers.copyAgain',
  'transfers.history', 'transfers.report', 'transfers.items', 'transfers.exportCsv', 'transfers.openFolder', 'transfers.current', 'openLink', 'setTheme'
] as const
export type Method = (typeof METHODS)[number]
export type Reply = { ok: true; value: unknown } | { ok: false; message: string; details: string }
export const CHANNEL = 'api'
export const PAGE_SIZE = 200
/** What the preload script gives the window. */
export interface Bridge {
  call(method: Method, args: unknown[]): Promise<Reply>
  listen(name: 'progress' | 'found', callback: (value: unknown) => void): () => void
}
