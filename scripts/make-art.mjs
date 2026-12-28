// Draws the temporary app icon and the installer's side picture (Groundwork-Brand guides/product-ui.md, section 7).
// Usage: npm run art   (rewrites the files in build/)
import { app, BrowserWindow } from 'electron'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const build = resolve('build')
const fonts = pathToFileURL(resolve('src/renderer/brand/fonts')).href

/** An open square and its solid copy, in a 100-unit box. The same drawing as AppMark in the app. */
const mark = (color, size) => `<svg viewBox="0 0 100 100" width="${size}" height="${size}">
  <path d="M62,28 V12 H12 V62 H28" fill="none" stroke="${color}" stroke-width="10"/><rect x="42" y="42" width="46" height="46" fill="#a98cd1"/></svg>`
const page = (body) => `<!doctype html><style>
  @font-face { font-family: Archivo; src: url(${fonts}/archivo-800-latin.woff2); font-weight: 600 900 }
  @font-face { font-family: Inter; src: url(${fonts}/inter-400-latin.woff2); font-weight: 300 700 }
  body { margin: 0; overflow: hidden } body > * { position: absolute; left: 0; right: 0; text-align: center; line-height: 1 }</style>${body}`
const tile = (inset) => {
  const side = 1024 - 2 * inset
  return page(`<div style="left:${inset}px;top:${inset}px;width:${side}px;height:${side}px;border-radius:${side * 40 / 236}px;background:#1c2126;display:grid;place-items:center">${mark('#f7f4ef', side * 0.62)}</div>`)
}
const sidebar = page(`<div style="inset:0;background:#15101f"></div><div style="top:70px">${mark('#f5f1fb', 56)}</div>
  <div style="top:142px;font:700 19px/1 Archivo;color:#f5f1fb">EasyTransfer</div><div style="top:283px;font:500 10px/1 Inter;color:#aa9fc2">Groundwork Robotics</div>`)

async function draw(html, width, height) {
  const window = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  const file = join(app.getPath('temp'), `easytransfer-art-${process.pid}.html`)
  writeFileSync(file, html)
  await window.loadFile(file)
  await window.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))')
  const image = await window.webContents.capturePage({ x: 0, y: 0, width, height })
  window.destroy()
  const size = image.getSize()
  if (size.width !== width || size.height !== height) throw new Error(`Drew ${size.width} x ${size.height}, not ${width} x ${height}`)
  return image
}

/** A 24-bit bitmap, the only kind the Windows installer reads. */
function bmp(image) {
  const { width, height } = image.getSize()
  const from = image.toBitmap()
  const row = Math.ceil(width * 3 / 4) * 4
  const out = Buffer.alloc(54 + row * height)
  out.write('BM')
  out.writeUInt32LE(out.length, 2); out.writeUInt32LE(54, 10); out.writeUInt32LE(40, 14)
  out.writeInt32LE(width, 18); out.writeInt32LE(height, 22); out.writeUInt16LE(1, 26); out.writeUInt16LE(24, 28); out.writeUInt32LE(row * height, 34)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) from.copy(out, 54 + (height - 1 - y) * row + x * 3, (y * width + x) * 4, (y * width + x) * 4 + 3)
  return out
}

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  writeFileSync(join(build, 'icon.png'), (await draw(tile(40), 1024, 1024)).toPNG())
  writeFileSync(join(build, 'icon-mac.png'), (await draw(tile(100), 1024, 1024)).toPNG())
  writeFileSync(join(build, 'installerSidebar.bmp'), bmp(await draw(sidebar, 164, 314)))
  app.exit()
}).catch((e) => { console.error(e); app.exit(1) })
