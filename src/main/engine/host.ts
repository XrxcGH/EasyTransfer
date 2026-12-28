import type { EngineClient } from './client'
import type { Engine } from './process'

export interface EngineHost {
  client(): EngineClient
  /** Starts the engine again if it stopped. Refuses if it already needed that within the last minute. */
  revive(): Promise<void>
  stop(): Promise<void>
}

export async function createEngineHost(start: () => Promise<Engine>, now: () => number = Date.now): Promise<EngineHost> {
  let engine = await start()
  let alive = true
  let lastRevival = -Infinity
  let reviving: Promise<void> | null = null
  const watch = (current: Engine): void => { current.onExit(() => { if (current === engine) alive = false }) }
  watch(engine)

  return {
    client: () => engine.client,
    revive() {
      if (alive) return Promise.resolve()
      reviving ??= (async () => {
        if (now() - lastRevival < 60_000) throw new Error('The copying engine keeps stopping')
        lastRevival = now()
        engine = await start()
        alive = true
        watch(engine)
      })().finally(() => { reviving = null })
      return reviving
    },
    stop: () => engine.stop()
  }
}
