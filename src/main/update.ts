// Updates from the app's GitHub releases. Windows downloads them and installs them when the app closes. A Mac, where
// installing needs a paid Apple signature, and a Windows copy installed for all users, where it needs an administrator,
// only say there is one and open its download.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APP_NAME, SOURCE_URL } from '../shared/app-info'
import type { UpdateStatus } from '../shared/ipc'
import type { Transfer } from '../shared/types'

export const FIRST_CHECK_MS = 30_000
export const CHECK_EVERY_MS = 4 * 60 * 60 * 1000
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/

/** Whether an update has to wait. A paused copy is still part-way, even if nothing is copying. */
export const holdsUpdate = (busy: boolean, transfers: Transfer[]): boolean =>
  busy || transfers.some((t) => t.state === 'running' || t.state === 'paused')

/** build/installer.nsh leaves this file when it installs for all users. */
export const installedForAllUsers = (resources: string): boolean => existsSync(join(resources, 'all-users'))

/** The part of electron-updater's autoUpdater that is used. */
export interface UpdateEngine {
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<{ isUpdateAvailable: boolean; updateInfo: { version: string } } | null>
  downloadUpdate(): Promise<unknown>
}
export interface UpdateOptions {
  /** Null where updates can't work, such as a development build. */
  engine: UpdateEngine | null
  /** True where the person installs updates. */
  manual: boolean
  /** How the file they download ends. */
  installer?: 'mac.dmg' | 'setup.exe'
  /** Where the off switch is saved. */
  file: string
  openExternal(url: string): Promise<void>
  onChange(status: UpdateStatus): void
}
export interface Updates {
  start(): void
  status(): UpdateStatus
  /** `asked` is true when the person asked, so that a failure is shown. */
  check(asked: boolean): Promise<void>
  /** Downloads the update, or on a Mac opens its download. */
  get(): Promise<void>
  setAutomatic(on: boolean): void
  /** Call before quitting. An unfinished copy keeps the update for another time. */
  beforeQuit(held: boolean): void
}

/** On unless the person turned it off. A file that can't be read may say off, so it counts as off. */
function readAutomatic(file: string): boolean {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { automatic?: unknown }).automatic === true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

export function createUpdates({ engine, manual, installer = 'mac.dmg', file, openExternal, onChange }: UpdateOptions): Updates {
  let automatic = readAutomatic(file)
  /** The person asked for this update, so it installs even with automatic updates off. */
  let wanted = false
  let state: UpdateStatus['state'] = 'idle'
  let version: string | null = null

  const status = (): UpdateStatus => ({
    supported: engine !== null, automatic, manual, version,
    // A download that won't be installed is still only on offer.
    state: state === 'ready' && !automatic && !wanted ? 'available' : state
  })
  const set = (next: UpdateStatus['state'], found = version): void => {
    state = next
    version = found
    onChange(status())
  }

  async function download(asked: boolean): Promise<void> {
    set('downloading')
    try {
      // electron-updater listens for the quit only if installing is allowed while it downloads. After that it stays
      // refused until beforeQuit, so that a quit which skips the close handler installs nothing.
      engine!.autoInstallOnAppQuit = true
      await engine!.downloadUpdate()
      set('ready')
    } catch (e) {
      console.error('Could not download the update:', e)
      set(asked ? 'downloadFailed' : 'idle')
    } finally {
      engine!.autoInstallOnAppQuit = false
    }
  }

  async function check(asked: boolean): Promise<void> {
    if (!engine || state === 'checking' || state === 'downloading' || (!asked && !automatic)) return
    const before = state
    set('checking')
    try {
      const result = await engine.checkForUpdates()
      if (!result) throw new Error('No answer about updates')
      if (!result.isUpdateAvailable) return set('current', null)
      const found = result.updateInfo.version
      if (!VERSION.test(found)) throw new Error(`Not a version number: ${found}`)
      if (before === 'ready' && found === version) return set('ready')
      set('available', found)
      if (!manual && automatic) await download(asked)
    } catch (e) {
      // Being offline is normal, so a check that nobody asked for says nothing.
      console.error('Could not check for updates:', e)
      set(before === 'ready' ? 'ready' : asked ? 'failed' : before)
    }
  }

  return {
    status, check,
    start() {
      if (!engine) return
      const look = (): void => { void check(false) }
      setTimeout(look, FIRST_CHECK_MS).unref()
      setInterval(look, CHECK_EVERY_MS).unref()
    },
    async get() {
      if (!engine || !version || status().state !== 'available') return
      if (manual) return openExternal(`${SOURCE_URL}/releases/download/v${version}/${APP_NAME}-${version}-${installer}`)
      wanted = true
      await download(true)
    },
    setAutomatic(on) {
      writeFileSync(file, JSON.stringify({ automatic: on }))
      automatic = on
      if (!on) wanted = false
      onChange(status())
      if (on) void check(false)
    },
    beforeQuit(held) {
      const install = !held && status().state === 'ready'
      if (engine) engine.autoInstallOnAppQuit = install
      if (version) console.log(`Update ${version}: ${install ? 'installing on quit' : 'not installing on this quit'}`)
    }
  }
}
