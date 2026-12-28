import { useEffect } from 'react'
import type { Api } from '../../shared/ipc'
import { count } from '../format'
import type { Problem } from '../use-task'
import { ProblemNote } from './ProblemNote'

/** Copy again, kept outside the screens that offer it, so leaving them loses nothing. */
export interface CopyAgain { id: string | null; busy: boolean; found: number; problem: Problem | null; start(id: string): void; clear(): void }

export function CopyAgainNotice({ api, again }: { api: Api; again: CopyAgain }) {
  const { clear } = again
  useEffect(() => clear, [clear]) // a problem has been seen once this closes
  return again.busy ? <Scanning api={api} found={again.found} /> : <ProblemNote problem={again.problem} />
}

/** Shown while the app looks through the person's files. */
export function Scanning({ api, found }: { api: Api; found: number }) {
  return (
    <div role="status">
      <p>Looking through your files. {count(found, 'item')} so far.</p>
      <button onClick={() => void api.plan.cancel()}>Cancel</button>
    </div>
  )
}

export function SigningIn({ api }: { api: Api }) {
  return (
    <div className="notice notice-info" role="status">
      <p>Finish signing in with your browser. This screen updates when you're done.</p>
      <button onClick={() => void api.accounts.cancelConnect()}>Cancel sign-in</button>
    </div>
  )
}
