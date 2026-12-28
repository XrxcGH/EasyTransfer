/** How long to wait before each new try, after a lost connection or a busy service. */
export const WAITS_MS = [1000, 2000, 4000, 8000, 16_000]

/** Ends early if the signal aborts. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((next) => {
    if (signal.aborted) { next(); return }
    const stop = (): void => { clearTimeout(timer); next() }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); next() }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}
