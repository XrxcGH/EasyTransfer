import { app, BrowserWindow, dialog, ipcMain, Menu, net, powerSaveBlocker, safeStorage, session, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { APP_NAME } from '../shared/app-info'
import { CHANNEL, type Reply } from '../shared/ipc'
import { createAccounts } from './accounts'
import { createEngineHost, type EngineHost } from './engine/host'
import { startEngine, type SecretBox } from './engine/process'
import { createApi } from './ipc'
import type { Platform } from './planner/names'
import { createProviders, type Provider, type Providers } from './providers'
import { createTestProvider } from './providers/folder-for-tests'
import { builtInRegistration } from './registration'
import { openStore } from './store'
import { TransferRunner } from './transfer/runner'
import { rawText } from './user-error'

const PAGE = process.env.ELECTRON_RENDERER_URL && !app.isPackaged
  ? process.env.ELECTRON_RENDERER_URL : pathToFileURL(join(import.meta.dirname, '../renderer/index.html')).href
/** Whole-app tests copy from one folder to another instead of using real accounts. Installed apps ignore this. */
const testing = !app.isPackaged && process.env.EASYTRANSFER_TEST_SOURCE
  ? { source: resolve(process.env.EASYTRANSFER_TEST_SOURCE), dest: resolve(process.env.EASYTRANSFER_TEST_DEST ?? '.') } : null

/** Automated tests keep the window off the screen, so they never interrupt the person at the computer. */
const inBackground = process.env.EASYTRANSFER_BACKGROUND === '1'
if (inBackground) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

/** The same colors as --titlebar-bg and --titlebar-text in brand/tokens.css. */
const TITLE_BAR = {
  iris: { dark: { color: '#0d0914', symbolColor: '#f5f1fb' }, light: { color: '#e7def3', symbolColor: '#1e1530' } },
  graphite: { dark: { color: '#111418', symbolColor: '#f7f4ef' }, light: { color: '#eae5dc', symbolColor: '#1c2126' } }
} as const

let window: BrowserWindow | null = null
let quitting = false

const secrets: SecretBox = {
  encrypt: (text) => safeStorage.encryptString(text),
  decrypt: (data) => safeStorage.decryptString(data)
}

function createWindow(): BrowserWindow {
  const created = new BrowserWindow({
    title: APP_NAME, width: 1100, height: 760, minWidth: 820, minHeight: 560, show: false, backgroundColor: '#15101f',
    titleBarStyle: 'hidden', titleBarOverlay: { ...TITLE_BAR.iris.dark, height: 40 },
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: !inBackground
    },
    // Without the last option, a Mac moves the window back onto the screen.
    ...(inBackground && { x: -20_000, y: 0, focusable: false, skipTaskbar: true, enableLargerThanScreen: true })
  })
  created.once('ready-to-show', () => { if (inBackground) created.showInactive(); else created.show() })
  // The window only ever shows the app's own page.
  created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  created.webContents.on('will-navigate', (event) => { event.preventDefault() })
  void created.loadURL(PAGE)
  return created
}

function engineBinary(): string {
  const name = process.platform === 'win32' ? 'rclone.exe' : 'rclone'
  return app.isPackaged ? join(process.resourcesPath, 'rclone', name)
    : join(app.getAppPath(), 'resources/rclone', `${process.platform}-${process.arch}`, name)
}

function testProviders(source: string): Providers {
  const drive: Provider = createTestProvider(source)
  return { drive, dropbox: { ...drive, service: 'dropbox', displayName: 'Dropbox', registered: false } }
}

async function start(): Promise<void> {
  console.log(`${APP_NAME} ${app.getVersion()}, a Groundwork Robotics project`)
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => { answer(false) })
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("This computer's password storage isn't available, so sign-ins can't be kept safe.")
  }

  const dataDir = app.getPath('userData')
  const store = openStore(join(dataDir, 'transfers.sqlite'))
  const host: EngineHost = await createEngineHost(() => startEngine({ binary: engineBinary(), dataDir: join(dataDir, 'engine'), secrets }))
  const client = (): ReturnType<EngineHost['client']> => host.client()
  const providers = testing ? testProviders(testing.source) : createProviders(builtInRegistration())
  const accounts = createAccounts({ client, store, providers })
  if (!testing) await accounts.refresh().catch((e: unknown) => { console.error('Could not check accounts:', rawText(e)) })
  else if (store.accounts.list().length === 0) store.accounts.save({ id: randomUUID(), service: 'drive', label: 'Test account', status: 'ok' })

  let blocker: number | null = null
  const platform = process.platform as Platform
  const runner = new TransferRunner({
    store, client, platform,
    provider: (account) => providers[account.service]!,
    reviveEngine: () => host.revive(),
    isOnline: () => Promise.resolve(net.isOnline()),
    onSignInNeeded: (id) => { accounts.markNeedsSignIn(id) },
    keepAwake: (on) => {
      if (on) blocker ??= powerSaveBlocker.start('prevent-app-suspension')
      else if (blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null }
    }
  })
  const send = (name: 'progress' | 'found', value: unknown): void => {
    if (window && !window.isDestroyed()) window.webContents.send(`${CHANNEL}:${name}`, value)
  }
  runner.on('progress', (p) => { send('progress', p) })

  const api = createApi({
    store, client, accounts, providers, runner, platform, reviveEngine: () => host.revive(),
    chooseFolder: async () => {
      if (testing) return testing.dest
      const { filePaths } = await dialog.showOpenDialog(window!, { properties: ['openDirectory', 'createDirectory'], title: 'Choose where to save the copy' })
      return filePaths[0] ?? null
    },
    chooseSaveFile: async (name) => {
      if (testing) return join(testing.dest, '..', 'report.csv')
      const { filePath } = await dialog.showSaveDialog(window!, { defaultPath: name, filters: [{ name: 'CSV', extensions: ['csv'] }] })
      return filePath || null
    },
    openPath: (path) => shell.openPath(path),
    openExternal: (url) => shell.openExternal(url),
    onFound: (count) => { send('found', count) },
    setTheme: (theme, mode) => { if (process.platform === 'win32') window?.setTitleBarOverlay({ ...TITLE_BAR[theme][mode], height: 40 }) },
    ...(testing && { ownsLocation: () => true })
  })
  ipcMain.handle(CHANNEL, async (event, method: unknown, args: unknown): Promise<Reply> => {
    const frame = event.senderFrame
    if (!window || frame !== window.webContents.mainFrame || !frame.url.startsWith(PAGE)) {
      return { ok: false, message: 'Not allowed.', details: '' }
    }
    return api.dispatch(String(method), args)
  })

  window = createWindow()
  runner.resumeWhenOnline()
  window.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    void (async () => {
      if (runner.busy) {
        const { response } = await dialog.showMessageBox(window!, {
          type: 'question', message: 'A copy is still running.', detail: 'You can pause it now and resume it next time you open the app.',
          buttons: ['Pause and quit', 'Keep copying'], defaultId: 1, cancelId: 1
        })
        if (response !== 0) return
      }
      quitting = true
      await runner.close().catch(() => {})
      await host.stop().catch(() => {})
      store.close()
      app.quit()
    })()
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => { app.quit() })
  app.whenReady().then(start).catch((e: unknown) => {
    dialog.showErrorBox(`${APP_NAME} couldn't start`, `Restart your computer and try again. If it still doesn't open, install it again.\n\n${rawText(e)}`)
    app.exit(1)
  })
}
