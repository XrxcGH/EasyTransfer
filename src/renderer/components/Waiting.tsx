import { useEffect, useState } from 'react'
import type { Api } from '../../shared/ipc'
import { count } from '../format'

/** Shown while the app looks through the person's files. */
export function Scanning({ api }: { api: Api }) {
  const [found, setFound] = useState(0)
  useEffect(() => api.plan.onFound(setFound), [api])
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
