import type { ZodType } from 'zod'
import type { EngineClient } from '../../src/main/engine/client'

export interface Call { method: string; params: Record<string, unknown> }

/** Answers calls with canned replies and remembers what was asked. */
export function fakeClient(reply: (method: string, params: Record<string, unknown>) => unknown): EngineClient & { calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    async call<T>(method: string, params: object, schema: ZodType<T>): Promise<T> {
      calls.push({ method, params: params as Record<string, unknown> })
      return schema.parse(await reply(method, params as Record<string, unknown>))
    },
    startJob: () => Promise.reject(new Error('not used')),
    waitJob: () => Promise.reject(new Error('not used')),
    jobFinished: () => Promise.resolve(true),
    bytes: () => Promise.resolve(0)
  }
}
