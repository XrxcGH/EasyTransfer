import type {
  Account, DuplicatePage, FilePage, FileQuery, GoogleFormats, ItemState, LeaveOut, PauseReason, PlannedItem, PlanSummary, Progress, ReportSummary, ScanFile, ScanRow, ScanSummary, ScanTotal, Selected, ServiceId, SourceEntry, TransferState, TypeRow
} from './types'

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
  leaveOut?: LeaveOut | undefined
}
export interface PlanResult { transferId: string; destRoot: string; summary: PlanSummary }
export interface HistoryRow {
  id: string; accountId: string; accountLabel: string; destRoot: string; createdAt: string
  state: TransferState; pauseReason: PauseReason | null; counts: Record<ItemState, number>
}

export interface UpdateStatus {
  /** False in a development build. */
  supported: boolean
  automatic: boolean
  /** True where the person installs updates: a Mac, or Windows installed for all users. */
  manual: boolean
  state: 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'failed' | 'downloadFailed'
  /** The newer version, once one is found. */
  version: string | null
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
    /** For a folder picked with chooseFolder. */
    freeBytes(folder: string): Promise<number>
    create(request: PlanRequest): Promise<PlanResult>
    /** Stops a scan too, as the two never run together. */
    cancel(): Promise<void>
    onFound(callback: (count: number) => void): () => void
  }
  /** Looks through an account without copying. The latest scan is kept until another starts or the app closes. */
  scan: {
    /** Scans everything if nothing is given. */
    start(accountId: string, selection: Selected[]): Promise<ScanSummary>
    discard(): Promise<void>
    inside(accountId: string, id: string): Promise<ScanRow[]>
    files(accountId: string, query: FileQuery, offset: number): Promise<FilePage>
    types(accountId: string): Promise<TypeRow[]>
    duplicates(accountId: string, offset: number): Promise<DuplicatePage>
    /** The next files of one group, counted from the first group of all. */
    sameFiles(accountId: string, group: number, offset: number): Promise<ScanFile[]>
    total(accountId: string, ids: string[], leaveOut: LeaveOut): Promise<ScanTotal>
    /** False if the person closed the save window. */
    exportCsv(accountId: string): Promise<boolean>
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
    /** For a copy that hasn't reported any progress since the app opened. */
    sizes(id: string): Promise<Pick<Progress, 'bytesDone' | 'bytesKnown'>>
    onProgress(callback: (progress: Progress) => void): () => void
  }
  updates: {
    status(): Promise<UpdateStatus>
    check(): Promise<void>
    /** Downloads the update, or on a Mac opens its download. */
    get(): Promise<void>
    setAutomatic(automatic: boolean): Promise<void>
    onChange(callback: (status: UpdateStatus) => void): () => void
  }
  openLink(url: string): Promise<void>
  /** Colors the window's own buttons to match. */
  setMode(mode: Mode): Promise<void>
}

/** Everything the window may ask for. The preload script exposes nothing else. */
export const METHODS = [
  'accounts.services', 'accounts.list', 'accounts.connect', 'accounts.cancelConnect', 'accounts.reconnect', 'accounts.paused', 'accounts.remove',
  'browse.roots', 'browse.list', 'browse.size', 'plan.chooseFolder', 'plan.freeBytes', 'plan.create', 'plan.cancel',
  'scan.start', 'scan.discard', 'scan.inside', 'scan.files', 'scan.types', 'scan.duplicates', 'scan.sameFiles', 'scan.total', 'scan.exportCsv',
  'transfers.start', 'transfers.pause', 'transfers.resume', 'transfers.cancel', 'transfers.retryFailed', 'transfers.copyAgain',
  'transfers.history', 'transfers.report', 'transfers.items', 'transfers.exportCsv', 'transfers.openFolder', 'transfers.current', 'transfers.sizes', 'openLink', 'setMode',
  'updates.status', 'updates.check', 'updates.get', 'updates.setAutomatic'
] as const
export type Method = (typeof METHODS)[number]
export type Reply = { ok: true; value: unknown } | { ok: false; message: string; details: string }
export const CHANNEL = 'api'
export const PAGE_SIZE = 200
/** What the preload script gives the window. */
export interface Bridge {
  call(method: Method, args: unknown[]): Promise<Reply>
  listen(name: 'progress' | 'found' | 'updates', callback: (value: unknown) => void): () => void
}
