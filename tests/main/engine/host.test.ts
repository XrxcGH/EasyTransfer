import { expect, test, vi } from 'vitest'
import { createEngineHost } from '../../../src/main/engine/host'
import type { Engine } from '../../../src/main/engine/process'
import { fakeClient } from '../../helpers/fake-client'

function fakeEngines() {
  const started: { crash: () => void; engine: Engine }[] = []
  const start = vi.fn(() => {
    let onExit = (): void => {}
    const engine: Engine = {
      client: fakeClient(() => ({})), address: { port: 1, user: '', password: '' }, stop: vi.fn(() => Promise.resolve()),
      onExit: (callback) => { onExit = callback }
    }
    started.push({ engine, crash: () => { onExit() } })
    return Promise.resolve(engine)
  })
  return { start, started }
}

test('restarts once after a crash, however many ask', async () => {
  const { start, started } = fakeEngines()
  const host = await createEngineHost(start)
  started[0]!.crash()
  await Promise.all([host.revive(), host.revive(), host.revive()])
  expect(start).toHaveBeenCalledTimes(2)
  expect(host.client()).toBe(started[1]!.engine.client)
})

test('gives up if it stops again within a minute, then allows a later try', async () => {
  let now = 0
  const { start, started } = fakeEngines()
  const host = await createEngineHost(start, () => now)
  started[0]!.crash()
  await host.revive()
  now = 30_000
  started[1]!.crash()
  await expect(host.revive()).rejects.toThrow()
  now = 90_001
  await host.revive()
  expect(start).toHaveBeenCalledTimes(3)
})

test('does nothing while the engine is running, and stops it on request', async () => {
  const { start, started } = fakeEngines()
  const host = await createEngineHost(start)
  await host.revive()
  expect(start).toHaveBeenCalledTimes(1)
  await host.stop()
  expect(started[0]!.engine.stop).toHaveBeenCalled()
})
