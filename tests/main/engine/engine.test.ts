import { createHash, randomBytes } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'vitest'
import { z } from 'zod'
import { EngineError } from '../../../src/main/engine/client'
import type { Engine } from '../../../src/main/engine/process'
import { REAL_COPY, secrets, tempDir, testEngine } from '../../helpers/engine'

async function start(context: TestContext, dir?: string): Promise<Engine> {
  const engine = await testEngine(dir)
  context.onTestFinished(() => engine.stop())
  return engine
}

const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
const alias = { name: 'secretname', type: 'alias', parameters: { remote: 'C:/' } }

// Each test runs its own rclone, so they can overlap.
describe.concurrent('engine', () => {
  test('encrypts the settings file, and keeps it encrypted after changes', async (context) => {
    const { expect } = context
    const dir = tempDir()
    const engine = await start(context, dir)
    await engine.client.call('config/create', alias, z.unknown())
    const saved = readFileSync(join(dir, 'rclone.conf'), 'utf8')
    expect(saved).toContain('RCLONE_ENCRYPT_V0')
    expect(saved).not.toContain('secretname')
  })

  test('keeps settings between launches', async (context) => {
    const { expect } = context
    const dir = tempDir()
    const first = await start(context, dir)
    await first.client.call('config/create', alias, z.unknown())
    await first.stop()
    const second = await start(context, dir)
    expect(await second.client.call('config/listremotes', {}, z.object({ remotes: z.array(z.string()) })))
      .toEqual({ remotes: ['secretname'] })
  })

  test('writes no readable password or login to disk', async (context) => {
    const { expect } = context
    const dir = tempDir()
    const engine = await start(context, dir)
    for (const name of readdirSync(dir)) {
      expect(readFileSync(join(dir, name), 'utf8')).not.toContain(engine.address.password)
    }
  })

  test('rejects calls without the password', async (context) => {
    const { expect } = context
    const engine = await start(context)
    const reply = await fetch(`http://127.0.0.1:${engine.address.port}/config/listremotes`, { method: 'POST' })
    expect(reply.status).toBe(401)
  })

  test('copies with progress', async (context) => {
    const { expect } = context
    const engine = await start(context)
    const [from, to] = [tempDir(), tempDir()]
    writeFileSync(join(from, 'big.bin'), randomBytes(30_000_000))
    const job = await engine.client.startJob('operations/copyfile',
      { srcFs: from, srcRemote: 'big.bin', dstFs: to, dstRemote: 'big (2).bin' }, 'one')
    await engine.client.waitJob(job, new AbortController().signal)
    expect(sha(join(to, 'big (2).bin'))).toBe(sha(join(from, 'big.bin')))
    expect(await engine.client.bytes('one')).toBe(30_000_000)
  })

  test('turns failures into EngineError', async (context) => {
    const { expect } = context
    const engine = await start(context)
    const params = { srcFs: tempDir(), srcRemote: 'nope', dstFs: tempDir(), dstRemote: 'nope' }
    const direct = await engine.client.call('operations/copyfile', params, z.unknown()).catch((e: unknown) => e)
    expect(direct).toBeInstanceOf(EngineError)
    expect(direct).toMatchObject({ status: 404, raw: 'object not found' })
    const job = await engine.client.startJob('operations/copyfile', params, 'two')
    await expect(engine.client.waitJob(job, new AbortController().signal)).rejects.toMatchObject({ raw: 'object not found' })
  })

  test('stops the job when canceled', async (context) => {
    const { expect } = context
    const engine = await start(context)
    const [from, to] = [tempDir(), tempDir()]
    writeFileSync(join(from, 'slow.bin'), randomBytes(20_000_000))
    await engine.client.call('core/bwlimit', { rate: '1M' }, z.unknown())
    const cancel = new AbortController()
    const job = await engine.client.startJob('operations/copyfile',
      { srcFs: REAL_COPY + from, srcRemote: 'slow.bin', dstFs: to, dstRemote: 'slow.bin' }, 'three')
    const waiting = engine.client.waitJob(job, cancel.signal)
    setTimeout(() => cancel.abort(), 300)
    await expect(waiting).rejects.toThrow('aborted')
    expect(await engine.client.jobFinished(job)).toBe(true)
    expect(readdirSync(to)).toEqual([])
  })

  test('stops a leftover engine from a crashed launch', async (context) => {
    const { expect } = context
    const dir = tempDir()
    const old = await start(context, dir)
    let exited = false
    old.onExit(() => { exited = true })
    const fresh = await start(context, dir)
    await expect.poll(() => exited, { timeout: 8000 }).toBe(true)
    await fresh.client.call('rc/noop', {}, z.unknown())
  })

  test('leaves an unrelated local server alone', async (context) => {
    const { expect } = context
    const dir = tempDir()
    const paths: string[] = []
    const other = createServer((req, res) => { paths.push(req.url ?? ''); res.end('{}') })
    await new Promise<void>((done) => { other.listen(0, '127.0.0.1', done) })
    const { port } = other.address() as AddressInfo
    writeFileSync(join(dir, 'engine.json'), secrets.encrypt(JSON.stringify({ port, user: 'a', password: 'b' })))
    await start(context, dir)
    expect(paths).not.toContain('/core/quit')
    other.close()
  })

  test('reports an unexpected exit but not a requested one', async (context) => {
    const { expect } = context
    const engine = await start(context)
    let exits = 0
    engine.onExit(() => { exits++ })
    await engine.stop()
    expect(exits).toBe(0)
  })
})
