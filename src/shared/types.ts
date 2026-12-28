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
  checks: Record<CheckResult, number>
}
