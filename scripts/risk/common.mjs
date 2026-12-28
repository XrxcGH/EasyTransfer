// Shared helpers for the throwaway connection checks. Not part of the app.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const work = join(root, 'scripts/risk/.work')
mkdirSync(work, { recursive: true })

if (existsSync(join(root, '.env.local'))) process.loadEnvFile(join(root, '.env.local'))
export function env(name) {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is missing from .env.local. See docs/guides/app-registration.md.`)
  return value
}

const bundled = join(root, 'resources/rclone', `${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'rclone.exe' : 'rclone')
const binary = existsSync(bundled) ? bundled : 'rclone'

function freePort() {
  return new Promise((done) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => done(port))
    })
  })
}

export async function engine() {
  const passFile = join(work, 'pass')
  if (!existsSync(passFile)) writeFileSync(passFile, randomBytes(24).toString('hex'), { mode: 0o600 })
  const pass = readFileSync(passFile, 'utf8')
  const config = join(work, 'risk.conf')
  if (!existsSync(config)) {
    writeFileSync(config, '', { mode: 0o600 })
    spawnSync(binary, ['config', 'encryption', 'set', '--config', config], { input: `${pass}\n${pass}\n` })
    if (!readFileSync(config, 'utf8').includes('RCLONE_ENCRYPT_V0')) throw new Error('Could not encrypt the settings file')
  }
  const port = await freePort()
  const secret = randomBytes(24).toString('hex')
  const child = spawn(binary, ['rcd', '--config', config, '--rc-addr', `127.0.0.1:${port}`], {
    env: { ...process.env, RCLONE_CONFIG_PASS: pass, RCLONE_RC_USER: 'risk', RCLONE_RC_PASS: secret },
    stdio: 'ignore'
  })
  const auth = 'Basic ' + Buffer.from(`risk:${secret}`).toString('base64')
  async function call(method, params = {}) {
    const res = await fetch(`http://127.0.0.1:${port}/${method}`, {
      method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(params)
    })
    const body = await res.json()
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
    return body
  }
  for (let i = 0; ; i++) {
    try { await call('rc/noop'); break } catch (e) {
      if (i > 50) throw e
      await new Promise((r) => setTimeout(r, 100))
    }
  }
  const list = async (fs, remote = '', hashTypes = []) =>
    (await call('operations/list', { fs, remote, opt: { showHash: hashTypes.length > 0, hashTypes, metadata: false } })).list ?? []
  return {
    call, list,
    async connect(name, type, parameters) {
      const { remotes } = await call('config/listremotes')
      if (remotes?.includes(name)) return
      console.log(`Opening your browser to sign in: ${name}`)
      await call('config/create', { name, type, parameters })
    },
    async stop() { await call('core/quit').catch(() => {}); setTimeout(() => child.kill(), 5000).unref() }
  }
}

let failed = 0
export async function check(label, fn) {
  try {
    const detail = await fn()
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } catch (e) {
    failed++
    console.log(`FAIL  ${label}: ${e.message}`)
  }
}
export function assert(ok, message) { if (!ok) throw new Error(message) }

// Replaces names, IDs, and checksums so a saved reply can be published.
export function saveFixture(file, entries) {
  const code = (v) => 'x' + createHash('sha256').update(String(v)).digest('hex').slice(0, 12)
  const names = new Map()
  const safe = (name) => {
    if (!names.has(name)) {
      const ext = /\.[A-Za-z0-9]{1,5}$/.exec(name)?.[0] ?? ''
      names.set(name, `Item ${names.size + 1}${ext}`)
    }
    return names.get(name)
  }
  const out = entries.map((e) => ({
    Path: e.Path.split('/').map(safe).join('/'), Name: safe(e.Name), Size: e.Size, MimeType: e.MimeType,
    ModTime: '2026-01-01T00:00:00.000Z', IsDir: e.IsDir, ...(e.ID && { ID: code(e.ID) }),
    ...(e.Hashes && { Hashes: Object.fromEntries(Object.entries(e.Hashes).map(([k, v]) => [k, code(v)])) })
  }))
  const target = join(root, 'tests/fixtures', file)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, JSON.stringify(out, null, 2) + '\n')
}

export async function main(run) {
  const e = await engine()
  try { await run(e) } catch (err) { failed++; console.log(`STOPPED  ${err.message}`) } finally { await e.stop() }
  console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed')
  process.exitCode = failed ? 1 : 0
}
export const google = (scope) => ({ client_id: env('EASYTRANSFER_GOOGLE_CLIENT_ID'), client_secret: env('EASYTRANSFER_GOOGLE_CLIENT_SECRET'), scope })
export async function testFolder(e, fs) {
  const f = (await e.list(fs)).find((x) => x.IsDir && x.Name === 'EasyTransfer Test')
  assert(f, 'No folder named "EasyTransfer Test" at the top level. See the guide.')
  return f
}
