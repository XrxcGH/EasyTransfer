import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { CHECK_EVERY_MS, createUpdates, FIRST_CHECK_MS, holdsUpdate, installedForAllUsers, type UpdateOptions } from '../../src/main/update'
import type { UpdateStatus } from '../../src/shared/ipc'
import { tempDir } from '../helpers/engine'
import { transfer } from '../helpers/items'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

function updates(over: Partial<UpdateOptions> = {}, found: string | null = '1.2.0') {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const engine = {
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(async () => ({ isUpdateAvailable: found !== null, updateInfo: { version: found ?? '1.1.0' } })),
    downloadUpdate: vi.fn(async () => {})
  }
  const seen: UpdateStatus[] = []
  const openExternal = vi.fn(async (_url: string) => {})
  const file = join(tempDir(), 'updates.json')
  const made = createUpdates({ engine, manual: false, file, openExternal, onChange: (s) => { seen.push(s) }, ...over })
  /** Whether the update would be installed by quitting now. */
  const installs = (copying = false): boolean => { made.beforeQuit(copying); return engine.autoInstallOnAppQuit }
  return { made, engine, seen, openExternal, file, installs }
}

test('checks a little after starting, then every few hours', async () => {
  vi.useFakeTimers()
  const { made, engine } = updates({}, null)
  made.start()
  await vi.advanceTimersByTimeAsync(FIRST_CHECK_MS - 1)
  expect(engine.checkForUpdates).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(engine.checkForUpdates).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(CHECK_EVERY_MS)
  expect(engine.checkForUpdates).toHaveBeenCalledTimes(2)
})

test('downloads by itself and installs on quit', async () => {
  const { made, engine, installs } = updates()
  await made.check(false)
  expect(engine.downloadUpdate).toHaveBeenCalledTimes(1)
  expect(made.status()).toMatchObject({ state: 'ready', version: '1.2.0' })
  expect(installs()).toBe(true)
})

test.each(['paused', 'running'] as const)('a %s copy holds the update, even when nothing is copying right now', (state) => {
  expect(holdsUpdate(false, [transfer({ state })])).toBe(true)
})

test('a copy that is starting holds the update, and finished or canceled copies do not', () => {
  expect(holdsUpdate(true, [])).toBe(true)
  expect(holdsUpdate(false, [transfer({ state: 'finished' }), transfer({ state: 'canceled' }), transfer({ state: 'planned' })])).toBe(false)
})

test('knows an all-users install from the file the installer leaves', () => {
  const resources = tempDir()
  expect(installedForAllUsers(resources)).toBe(false)
  mkdirSync(resources, { recursive: true })
  writeFileSync(join(resources, 'all-users'), '')
  expect(installedForAllUsers(resources)).toBe(true)
})

test('installed for all users, offers the installer and never downloads it itself', async () => {
  const { made, engine, openExternal } = updates({ manual: true, installer: 'setup.exe' })
  await made.check(false)
  await made.get()
  expect(openExternal).toHaveBeenCalledWith('https://github.com/XrxcGH/OverEasy/releases/download/v1.2.0/OverEasy-1.2.0-setup.exe')
  expect(engine.downloadUpdate).not.toHaveBeenCalled()
})

test('a download the person asked for that fails is not called a failed check', async () => {
  const { made, engine } = updates()
  engine.downloadUpdate.mockRejectedValue(new Error('sha512 checksum mismatch'))
  await made.check(true)
  expect(made.status()).toMatchObject({ state: 'downloadFailed', version: '1.2.0' })
})

test('a download that fails leaves installing refused', async () => {
  const { made, engine } = updates()
  engine.downloadUpdate.mockRejectedValue(new Error('offline'))
  await made.check(false)
  expect(engine.autoInstallOnAppQuit).toBe(false)
})

test('a quit that skips the close handler installs nothing', async () => {
  const { made, engine } = updates()
  // electron-updater only listens for the quit if installing is allowed while it downloads.
  engine.downloadUpdate.mockImplementation(async () => { expect(engine.autoInstallOnAppQuit).toBe(true) })
  await made.check(false)
  expect(made.status().state).toBe('ready')
  expect(engine.autoInstallOnAppQuit).toBe(false)
})

test('does not install a release that has since been withdrawn', async () => {
  const { made, engine, installs } = updates()
  await made.check(false)
  engine.checkForUpdates.mockResolvedValue({ isUpdateAvailable: false, updateInfo: { version: '1.1.0' } })
  await made.check(false)
  expect(installs()).toBe(false)
})

test('does not install when a copy had to be paused to quit', async () => {
  const { made, installs } = updates()
  await made.check(false)
  expect(installs(true)).toBe(false)
})

test('the off switch stops checks and installing, and is remembered', async () => {
  const { made, engine, file, installs } = updates()
  await made.check(false)
  made.setAutomatic(false)
  expect(installs()).toBe(false)
  expect(made.status()).toMatchObject({ automatic: false, state: 'available' })
  await made.check(false)
  expect(engine.checkForUpdates).toHaveBeenCalledTimes(1)
  expect(updates({ file }).made.status().automatic).toBe(false)
})

test('with automatic updates off, an update the person asks for is downloaded and installed', async () => {
  const { made, engine, installs } = updates()
  made.setAutomatic(false)
  await made.check(true)
  expect(made.status().state).toBe('available')
  expect(engine.downloadUpdate).not.toHaveBeenCalled()
  await made.get()
  expect(made.status().state).toBe('ready')
  expect(installs()).toBe(true)
})

test('on a Mac, only says there is one and opens its download', async () => {
  const { made, engine, openExternal } = updates({ manual: true })
  await made.check(false)
  expect(made.status()).toMatchObject({ state: 'available', version: '1.2.0', manual: true })
  await made.get()
  expect(openExternal).toHaveBeenCalledWith('https://github.com/XrxcGH/OverEasy/releases/download/v1.2.0/OverEasy-1.2.0-mac.dmg')
  expect(engine.downloadUpdate).not.toHaveBeenCalled()
})

test('says nothing when a check it made itself fails, and says so when the person asked', async () => {
  const { made, engine } = updates()
  engine.checkForUpdates.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))
  await made.check(false)
  expect(made.status().state).toBe('idle')
  await made.check(true)
  expect(made.status().state).toBe('failed')
})

test('keeps a downloaded update through a later check that fails', async () => {
  const { made, engine } = updates()
  await made.check(false)
  engine.checkForUpdates.mockRejectedValue(new Error('offline'))
  await made.check(true)
  expect(made.status().state).toBe('ready')
})

test.each([
  ['no answer', null],
  ['a version that is not a number', { isUpdateAvailable: true, updateInfo: { version: '../../evil' } }]
])('refuses wrong data: %s', async (_what, answer) => {
  const { made, engine } = updates()
  engine.checkForUpdates.mockResolvedValue(answer as never)
  await made.check(true)
  expect(made.status().state).toBe('failed')
  expect(engine.downloadUpdate).not.toHaveBeenCalled()
})

test('a download that fails is tried again at the next check', async () => {
  const { made, engine } = updates()
  engine.downloadUpdate.mockRejectedValueOnce(new Error('sha512 checksum mismatch'))
  await made.check(false)
  expect(made.status().state).toBe('idle')
  await made.check(false)
  expect(made.status().state).toBe('ready')
})

test('a damaged setting counts as off', () => {
  const file = join(tempDir(), 'updates.json')
  writeFileSync(file, '{oops')
  expect(updates({ file }).made.status().automatic).toBe(false)
})

test('does nothing where updates cannot work', async () => {
  const { made } = updates({ engine: null })
  await made.check(true)
  await made.get()
  expect(made.status()).toMatchObject({ supported: false, state: 'idle' })
})
