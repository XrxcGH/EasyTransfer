export type ServiceId = 'drive' | 'dropbox' | 'hidrive'
export type EntryKind = 'folder' | 'file' | 'googleDoc' | 'paper' | 'unsupported'
export type Format = 'original' | 'docx' | 'xlsx' | 'pptx' | 'svg' | 'pdf' | 'html'

export interface Location {
  fs: string
  remote: string
  id: string | null
}

export interface SourceEntry {
  /** The service's own item ID. For HiDrive, the account ID plus the path. */
  key: string
  name: string
  kind: EntryKind
  location: Location
  size: number | null
  /** ISO 8601 */
  modified: string
  hashes: Record<string, string>
  mimeType: string
  webUrl: string | null
}

/** A ticked file or folder, with the folders above it from the top down. */
export interface Selected {
  entry: SourceEntry
  parents: SourceEntry[]
}

export interface Account {
  id: string
  service: ServiceId
  label: string
  status: 'ok' | 'needsSignIn'
  /** The service's own ID for the person. Missing if the service hasn't said yet. */
  owner?: string
}

export interface GoogleFormats {
  office: boolean
  pdf: boolean
}

export type ItemState = 'pending' | 'copying' | 'copied' | 'skipped' | 'unsupported' | 'failed'
export type CheckResult = 'verified' | 'sizeMatched' | 'exported'

export interface PlannedOutput {
  format: Format
  /** Path below the destination folder, always with forward slashes. */
  relPath: string
  state: ItemState
  check: CheckResult | null
  error: string | null
}

export interface PlannedItem {
  id: string
  entry: SourceEntry
  sourcePath: string
  outputs: PlannedOutput[]
  state: ItemState
  /** What happened, in plain words: renamed, converted, why it was skipped. */
  notes: string[]
  /** Raw error text, shown only under "Details". */
  details?: string[]
}

export type PauseReason = 'user' | 'signIn' | 'diskFull' | 'dailyLimit' | 'offline' | 'destinationMissing' | 'engineStopped'
export type TransferState = 'planned' | 'running' | 'paused' | 'canceled' | 'finished'

export interface Transfer {
  id: string
  accountId: string
  /** Kept so history still reads well after an account is removed. */
  accountLabel: string
  selection: Selected[]
  destRoot: string
  formats: GoogleFormats
  /** Missing in copies saved before filters existed. */
  leaveOut?: LeaveOut
  state: TransferState
  pauseReason: PauseReason | null
  createdAt: string
}

export interface PlanSummary {
  files: number
  folders: number
  knownBytes: number
  unknownSizes: number
  freeBytes: number
  toCopy: number
  /** Skipped by the person's own filter. */
  leftOut: number
  unchanged: number
  converted: number
  renamed: number
  unsupported: number
  unreadable: number
  unrecordedFilesPresent: boolean
}

export interface Progress {
  transferId: string
  state: TransferState
  pauseReason: PauseReason | null
  counts: Record<ItemState, number>
  bytesDone: number
  bytesKnown: number
  bytesPerSecond: number
  current: string[]
}

export interface ReportSummary {
  counts: Record<ItemState, number>
  converted: number
  renamed: number
  bytes: number
  /** Counted in "skipped" too. */
  leftOut: number
  checks: Record<CheckResult, number>
}

/** Files a copy skips on purpose. */
export interface LeaveOut { patterns: string[]; types: string[] }

export interface ScanSummary { files: number; folders: number; bytes: number; unknownSizes: number; unreadable: number }
/** A scanned file or folder. The ID is the keys from the top down, one per line, as in the file tree. */
export interface ScanRow {
  id: string; entry: SourceEntry; bytes: number; files: number; unknownSizes: number; unreadable: boolean
  /** Only some of what is inside was scanned. */
  partial: boolean
}
export interface ScanFile { id: string; path: string; entry: SourceEntry }
export interface FileQuery {
  name: string; smallest: number | null; largest: number | null
  /** Dates as YYYY-MM-DD. "After" includes the day itself, "before" doesn't. */
  after: string | null; before: string | null
  type: string | null; sort: 'size' | 'name' | 'newest'
}
export interface FilePage { rows: ScanFile[]; total: number; bytes: number }
export interface TypeRow { type: string; files: number; bytes: number }
/** "Count" is all of them. "Files" holds only the first page. */
export interface DuplicateGroup { size: number; count: number; certain: boolean; files: ScanFile[] }
export interface DuplicatePage { groups: DuplicateGroup[]; total: number; spare: number }
/** "Missing" counts folders whose contents aren't fully known, and items the scan didn't include. */
export interface ScanTotal { files: number; bytes: number; unknownSizes: number; missing: number }
