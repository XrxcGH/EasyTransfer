import type { PauseReason } from '../../shared/types'
import { EngineError } from '../engine/client'
import { rawText, UserError } from '../user-error'

export type Verdict = { kind: 'retry'; network: boolean } | { kind: 'item' } | { kind: 'pause'; reason: PauseReason }

const SIGN_IN = /invalid_grant|expired_access_token|invalid_access_token|token expired|fetch token|empty token found|no refresh token|refresh token is|authError|invalid_token/i
const DISK_FULL = /not enough space on the disk|no space left on device|ENOSPC|disk quota exceeded/i
const DAILY = /dailyLimitExceeded|daily limit exceeded/i
const NETWORK = /no such host|network is (unreachable|down)|dial tcp|connection (refused|reset|was forcibly closed|abort)|i\/o timeout|TLS handshake|unexpected EOF|Client\.Timeout|deadline exceeded|no route to host|server misbehaving/i
const BUSY = /rateLimitExceeded|too_many_(requests|write_operations)|Error (429|50[0234])\b|HTTP (error )?(429|50[0234])\b|backendError|internalError/i

/** File names can contain anything, so quoted text is ignored. */
const textOf = (e: unknown): string => rawText(e).replace(/"(?!https?:)[^"]*"/g, '""')

export function classify(e: unknown): Verdict {
  if (e instanceof EngineError && e.status === 0) return { kind: 'retry', network: false }
  if (e instanceof Error && 'code' in e && e.code === 'ENOSPC') return { kind: 'pause', reason: 'diskFull' }
  const text = textOf(e)
  if (SIGN_IN.test(text)) return { kind: 'pause', reason: 'signIn' }
  if (DISK_FULL.test(text)) return { kind: 'pause', reason: 'diskFull' }
  if (DAILY.test(text)) return { kind: 'pause', reason: 'dailyLimit' }
  if (NETWORK.test(text)) return { kind: 'retry', network: true }
  if (BUSY.test(text)) return { kind: 'retry', network: false }
  return { kind: 'item' }
}

const MESSAGES: [RegExp, string][] = [
  [/exportSizeLimitExceeded|too large to be exported/i, 'It is too large for Google to convert. The limit is about 10 MB.'],
  [/downloadQuotaExceeded/i, 'Too many people have downloaded it recently. Try again tomorrow.'],
  [/cannotDownload|cannotExport|cannot be downloaded/i, "The owner doesn't allow it to be downloaded."],
  [/restricted_content/i, "Dropbox doesn't allow it to be downloaded."],
  [/not.?found/i, 'It was moved or deleted at the source.'],
  [/insufficient.*permission|forbidden|no_permission|Error 403/i, "Your account isn't allowed to read it."],
  [/access is denied|permission denied|EACCES|EPERM|used by another process/i, "Your computer didn't allow the file to be saved. Check that it isn't open and that you can write to the folder."]
]

export function friendlyMessage(e: unknown): string {
  if (e instanceof UserError) return e.message
  const verdict = classify(e)
  if (verdict.kind === 'pause') return PAUSED[verdict.reason]
  if (verdict.kind === 'retry') return verdict.network ? PAUSED.offline : 'The service was too busy. Try again later.'
  const text = textOf(e)
  return MESSAGES.find(([pattern]) => pattern.test(text))?.[1] ?? "It couldn't be copied."
}

export const PAUSED: Record<PauseReason, string> = {
  user: 'Paused.',
  signIn: 'This account needs you to sign in again.',
  diskFull: 'The destination is full. Free up some space, then resume.',
  dailyLimit: "You've reached the service's daily limit. Resume tomorrow.",
  offline: 'There is no internet connection. Copying continues when it returns.',
  destinationMissing: "The destination isn't available. Reconnect the drive, then resume.",
  engineStopped: 'Copying stopped unexpectedly. Resume to try again. If it keeps happening, restart the app.'
}
