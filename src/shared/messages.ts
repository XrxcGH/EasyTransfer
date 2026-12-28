import type { PauseReason } from './types'

export const PAUSED: Record<PauseReason, string> = {
  user: 'Paused. Finished files are safe. A file that was only partly copied starts again.',
  signIn: 'This account needs you to sign in again.',
  diskFull: 'The destination is full. Free up some space, then resume.',
  dailyLimit: "You've reached the service's daily limit. Resume tomorrow.",
  offline: 'There is no internet connection. Copying continues when it returns.',
  destinationMissing: "The destination isn't available. Reconnect the drive, then resume.",
  engineStopped: 'Copying stopped unexpectedly. Resume to try again. If it keeps happening, restart the app.'
}
