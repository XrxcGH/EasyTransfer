import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { z } from 'zod'
import { createClient, type EngineAddress, type EngineClient } from './client'

export interface SecretBox {
  encrypt(text: string): Buffer
  decrypt(data: Buffer): string
}

export interface Engine {
  client: EngineClient
  address: EngineAddress
  stop(): Promise<void>
  /** Called only if rclone exits without being asked to. */
  onExit(callback: () => void): void
}

const savedAddress = z.object({ port: z.number(), user: z.string(), password: z.string() })
const secret = (): string => randomBytes(24).toString('hex')
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))
const exists = async (file: string): Promise<string | null> => readFile(file, 'utf8').catch(() => null)

function cleanEnvironment(): NodeJS.ProcessEnv {
  // The user's own RCLONE_ settings must not change how this app copies.
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('RCLONE_')))
}

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = createServer().once('error', fail).listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })
}

/** Stops an rclone left behind by a crash. Only our own can accept the saved login. */
async function stopLeftover(file: string, secrets: SecretBox): Promise<void> {
  try {
    const client = createClient(savedAddress.parse(JSON.parse(secrets.decrypt(await readFile(file)))))
    await client.call('core/pid', {}, z.object({ pid: z.number() }), AbortSignal.timeout(2000))
    await client.call('core/quit', {}, z.unknown(), AbortSignal.timeout(2000))
  } catch { /* nothing left over */ }
  await rm(file, { force: true })
}

function encryptSettings(binary: string, config: string, password: string): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(binary, ['config', 'encryption', 'set', '--config', config], {
      env: cleanEnvironment(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore']
    })
    child.once('error', fail).once('exit', () => done())
    child.stdin.on('error', () => {}).end(`${password}\n${password}\n`)
  })
}

async function prepareSettings(binary: string, dataDir: string, secrets: SecretBox): Promise<{ config: string; password: string }> {
  const config = join(dataDir, 'rclone.conf')
  const passwordFile = join(dataDir, 'settings.key')
  if (await exists(config) !== null) {
    try {
      return { config, password: secrets.decrypt(await readFile(passwordFile)) }
    } catch {
      // The keychain entry is gone, so the saved sign-ins can't be read. Start again; accounts will ask to sign in.
      await rename(config, `${config}.unreadable`)
    }
  }
  const password = secret()
  await writeFile(passwordFile, secrets.encrypt(password), { mode: 0o600 })
  const fresh = `${config}.new`
  await writeFile(fresh, '', { mode: 0o600 })
  await encryptSettings(binary, fresh, password)
  if (!(await exists(fresh))?.includes('RCLONE_ENCRYPT_V0')) throw new Error('Saved sign-ins could not be encrypted')
  await rename(fresh, config)
  return { config, password }
}

function waitForExit(child: ChildProcess, ms: number): Promise<boolean> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true)
  return new Promise((done) => {
    const timer = setTimeout(() => done(false), ms)
    child.once('exit', () => { clearTimeout(timer); done(true) })
  })
}

export async function startEngine(options: { binary: string; dataDir: string; secrets: SecretBox }): Promise<Engine> {
  const { binary, dataDir, secrets } = options
  await mkdir(dataDir, { recursive: true })
  const addressFile = join(dataDir, 'engine.json')
  await stopLeftover(addressFile, secrets)
  const settings = await prepareSettings(binary, dataDir, secrets)

  const address: EngineAddress = { port: await freePort(), user: secret(), password: secret() }
  await writeFile(addressFile, secrets.encrypt(JSON.stringify(address)), { mode: 0o600 })
  const child = spawn(binary, ['rcd', '--config', settings.config, '--rc-addr', `127.0.0.1:${address.port}`, '--ask-password=false'], {
    env: {
      ...cleanEnvironment(), RCLONE_CONFIG_PASS: settings.password,
      RCLONE_RC_USER: address.user, RCLONE_RC_PASS: address.password
    },
    windowsHide: true, stdio: 'ignore'
  })
  let failed: Error | null = null
  child.once('error', (e) => { failed = e })

  const client = createClient(address)
  for (const deadline = Date.now() + 15_000; ;) {
    if (failed) throw failed
    if (child.exitCode !== null) throw new Error('The copying engine stopped while starting')
    try { await client.call('rc/noop', {}, z.unknown()); break } catch (e) {
      if (Date.now() > deadline) { child.kill(); throw e }
      await sleep(50)
    }
  }

  let stopping = false
  return {
    client, address,
    onExit(callback) { child.once('exit', () => { if (!stopping) callback() }) },
    async stop() {
      stopping = true
      await client.call('core/quit', {}, z.unknown()).catch(() => {})
      if (!(await waitForExit(child, 5000))) { child.kill('SIGKILL'); await waitForExit(child, 2000) }
      await rm(addressFile, { force: true })
    }
  }
}
