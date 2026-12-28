// Draws the icon files and the installer's side picture from the drawings in src/renderer/brand/.
// Usage: npm run art   (rewrites the files in build/)
import { app, BrowserWindow } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const build = resolve('build')
const brand = resolve('src/renderer/brand')
const font = pathToFileURL(join(brand, 'fonts/hanken-grotesk-latin-wght-normal.woff2')).href
/** Each small size has its own drawing. Larger ones come from the 32 px drawing. */
const DRAWN = [16, 24, 32, 48]

const icon = (size) => readFileSync(join(brand, `landing-${DRAWN.includes(size) ? size : 32}.svg`), 'utf8')
  .replace(/ width="\d+" height="\d+">/, ` width="${size}" height="${size}">`)
const page = (body) => `<!doctype html><style>
  @font-face { font-family: 'Hanken Grotesk'; src: url(${font}); font-weight: 100 900 }
  body { margin: 0; overflow: hidden; font-family: 'Hanken Grotesk' } body > * { position: absolute; left: 0; right: 0; text-align: center; line-height: 1 } svg { display: block; margin: auto }</style>${body}`
const tile = (size, inset = 0) => page(`<div style="top:${inset}px;left:${inset}px;right:auto">${icon(size - 2 * inset)}</div>`)
const sidebar = page(`<style>div { width: 164px }</style><div style="top:0;height:314px;background:#eef3f2"></div><div style="top:76px">${icon(48)}</div>
  <div style="top:140px;font-weight:800;font-size:22px;color:#14302f">Filefall</div><div style="top:282px;font-weight:500;font-size:12px;color:#45605e">Made by Eric Dean</div>`)

async function draw(html, width, height) {
  const window = new BrowserWindow({ width: Math.max(width, 200), height: Math.max(height, 200), useContentSize: true, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } })
  const file = join(app.getPath('temp'), `filefall-art-${process.pid}.html`)
  writeFileSync(file, html)
  await window.loadFile(file)
  await window.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 300)))')
  const image = await window.webContents.capturePage({ x: 0, y: 0, width, height })
  window.destroy()
  const size = image.getSize()
  if (size.width !== width || size.height !== height) throw new Error(`Drew ${size.width} x ${size.height}, not ${width} x ${height}`)
  return image
}

/** A Windows icon: a list of sizes, then one PNG for each. */
function ico(images) {
  const pngs = images.map((image) => image.toPNG())
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4)
  let at = head.length
  images.forEach((image, n) => {
    const { width, height } = image.getSize()
    const row = 6 + 16 * n
    head[row] = width % 256; head[row + 1] = height % 256 // 256 is written as 0
    head.writeUInt16LE(1, row + 4); head.writeUInt16LE(32, row + 6); head.writeUInt32LE(pngs[n].length, row + 8); head.writeUInt32LE(at, row + 12)
    at += pngs[n].length
  })
  return Buffer.concat([head, ...pngs])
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
  writeFileSync(join(build, 'icon.png'), (await draw(tile(1024), 1024, 1024)).toPNG())
  writeFileSync(join(build, 'icon-mac.png'), (await draw(tile(1024, 100), 1024, 1024)).toPNG())
  const sizes = []
  for (const size of [...DRAWN, 256]) sizes.push(await draw(tile(size), size, size))
  writeFileSync(join(build, 'icon.ico'), ico(sizes))
  writeFileSync(join(build, 'installerSidebar.bmp'), bmp(await draw(sidebar, 164, 314)))
  app.exit()
}).catch((e) => { console.error(e); app.exit(1) })
