import { z, type ZodType } from 'zod'

export class EngineError extends Error {
  constructor(readonly status: number, readonly raw: string) {
    super(raw)
    this.name = 'EngineError'
  }
}

export interface EngineClient {
  call<T>(method: string, params: object, schema: ZodType<T>, signal?: AbortSignal): Promise<T>
  startJob(method: string, params: object, group: string): Promise<number>
  /** Throws EngineError if the job fails. Stops the job if the signal aborts. */
  waitJob(jobId: number, signal: AbortSignal): Promise<void>
  jobFinished(jobId: number): Promise<boolean>
  bytes(group: string): Promise<number>
}

export interface EngineAddress { port: number; user: string; password: string }

const failure = z.object({ error: z.string(), status: z.number().optional() })
const started = z.object({ jobid: z.number() })
const status = z.object({
  finished: z.boolean(), success: z.boolean(), error: z.string(),
  output: z.object({ status: z.number().optional() }).nullish().catch(null)
})
const stats = z.object({ bytes: z.number() })

export function createClient(address: EngineAddress): EngineClient {
  const authorization = 'Basic ' + Buffer.from(`${address.user}:${address.password}`).toString('base64')

  async function call<T>(method: string, params: object, schema: ZodType<T>, signal?: AbortSignal): Promise<T> {
    let response: Response
    try {
      response = await fetch(`http://127.0.0.1:${address.port}/${method}`, {
        method: 'POST', headers: { authorization, 'content-type': 'application/json' },
        body: JSON.stringify(params), ...(signal && { signal })
      })
    } catch (e) {
      if (signal?.aborted) throw e
      throw new EngineError(0, 'engine not reachable')
    }
    const text = await response.text()
    if (!response.ok) {
      let raw = `HTTP ${response.status}`
      try { raw = failure.parse(JSON.parse(text)).error } catch { /* not a JSON reply */ }
      throw new EngineError(response.status, raw)
    }
    return schema.parse(JSON.parse(text))
  }

  const jobStatus = (jobid: number) => call('job/status', { jobid }, status)

  return {
    call,
    async startJob(method, params, group) {
      return (await call(method, { ...params, _async: true, _group: group }, started)).jobid
    },
    async waitJob(jobid, signal) {
      let stopping = false
      for (let delay = 20; ; delay = Math.min(delay * 1.5, 400)) {
        if (signal.aborted && !stopping) {
          stopping = true
          await call('job/stop', { jobid }, z.unknown())
        }
        const job = await jobStatus(jobid)
        if (job.finished) {
          if (stopping) throw new DOMException('The copy was aborted', 'AbortError')
          if (!job.success) throw new EngineError(job.output?.status ?? 500, job.error)
          return
        }
        await new Promise((done) => setTimeout(done, stopping ? 50 : delay))
      }
    },
    async jobFinished(jobid) { return (await jobStatus(jobid)).finished },
    async bytes(group) { return (await call('core/stats', { group }, stats)).bytes }
  }
}
