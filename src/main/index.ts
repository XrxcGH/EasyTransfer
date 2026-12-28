import { app, BrowserWindow } from 'electron'
import { join } from 'node:path'
import { APP_NAME } from '../shared/app-info'

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    title: APP_NAME, width: 1100, height: 760, minWidth: 820, minHeight: 560, show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false
    }
  })
  window.once('ready-to-show', () => window.show())
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  return window
}

void app.whenReady().then(createWindow)
app.on('window-all-closed', () => app.quit())
