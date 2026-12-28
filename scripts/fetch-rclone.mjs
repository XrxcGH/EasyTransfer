// Downloads the pinned rclone, checks it, and extracts it to resources/rclone/<platform>-<arch>/.
// Usage: node scripts/fetch-rclone.mjs [platform-arch ...]
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import yauzl from 'yauzl'

const VERSION = 'v1.76.1'

// Copied from https://downloads.rclone.org/v1.76.1/SHA256SUMS
const ASSETS = {
  'win32-x64': ['windows-amd64', 'dd427474e0cdb8bf1461c742340c893f153ec7bede92e5c1c80659248ec1dfa8'],
  'darwin-arm64': ['osx-arm64', 'f8a11796fca19cf93e8f2ea9975c63ce976b48975af3f3ccf734441479eac292'],
  'darwin-x64': ['osx-amd64', 'e87e6578a46f1f4fc6c47f06cc998b738c6ef4499ead8409f1a85fef63386213']
}

/** @param {string} platform @param {string} arch @returns {[string, string]} */
function assetFor(platform, arch) {
  const found = ASSETS[`${platform}-${arch}`]
  if (!found) throw new Error(`No pinned rclone for ${platform}-${arch}`)
  return found
}

/** @param {string} platform @param {string} arch @returns {string} */
export function rcloneAsset(platform, arch) {
  return `rclone-${VERSION}-${assetFor(platform, arch)[0]}.zip`
}

/** @param {string} file @param {string} expected @returns {Promise<void>} */
export async function verifySha256(file, expected) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  const actual = hash.digest('hex')
  if (actual !== expected) throw new Error(`Wrong checksum for ${basename(file)}: expected ${expected}, got ${actual}`)
}

/** @param {string} zip @param {string} name @param {string} target @returns {Promise<void>} */
async function extractOne(zip, name, target) {
  const archive = await yauzl.openPromise(zip)
  try {
    for await (const entry of archive.eachEntry()) {
      if (basename(entry.fileName) !== name) continue
      await pipeline(await archive.openReadStreamPromise(entry), createWriteStream(target))
      return
    }
  } finally {
    archive.close()
  }
  throw new Error(`${name} is not in ${basename(zip)}`)
}

/** @param {string} platform @param {string} arch @returns {Promise<void>} */
async function fetchRclone(platform, arch) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const dir = join(root, 'resources/rclone', `${platform}-${arch}`)
  const name = platform === 'win32' ? 'rclone.exe' : 'rclone'
  const stamp = join(dir, `${VERSION}.ok`)
  if (existsSync(join(dir, name)) && existsSync(stamp)) return
  await mkdir(dir, { recursive: true })
  const asset = rcloneAsset(platform, arch)
  const zip = join(dir, asset)
  console.log(`Downloading ${asset}`)
  const response = await fetch(`https://downloads.rclone.org/${VERSION}/${asset}`)
  if (!response.ok || !response.body) throw new Error(`Download failed: HTTP ${response.status}`)
  await pipeline(response.body, createWriteStream(zip))
  await verifySha256(zip, assetFor(platform, arch)[1])
  await extractOne(zip, name, join(dir, `${name}.new`))
  await rename(join(dir, `${name}.new`), join(dir, name))
  await chmod(join(dir, name), 0o755)
  await rm(zip)
  await writeFile(stamp, '')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const wanted = process.argv.length > 2 ? process.argv.slice(2) : [`${process.platform}-${process.arch}`]
  for (const target of wanted) {
    const [platform = '', arch = ''] = target.split('-')
    await fetchRclone(platform, arch)
  }
}
