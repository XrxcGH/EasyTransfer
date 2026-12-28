import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api'

export interface Problem { message: string; details: string }

/** Runs one request at a time, and keeps its error to show. */
export function useTask() {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])

  const run = useCallback(async (work: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setProblem(null)
    try { await work() } catch (e) {
      if (here.current) setProblem({ message: e instanceof Error ? e.message : "That didn't work.", details: e instanceof ApiError ? e.details : '' })
    }
    if (here.current) setBusy(false)
  }, [])
  const clear = useCallback(() => { setProblem(null) }, [])
  return { busy, problem, run, clear }
}
