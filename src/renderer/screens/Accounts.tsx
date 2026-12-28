import { useEffect, useState } from 'react'
import { APP_NAME } from '../../shared/app-info'
import type { Api, ServiceInfo } from '../../shared/ipc'
import type { Account } from '../../shared/types'
import { ProblemNote } from '../components/ProblemNote'
import { useTask } from '../use-task'

export function Accounts({ api }: { api: Api }) {
  const [services, setServices] = useState<ServiceInfo[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [label, setLabel] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const { busy, problem, run } = useTask()

  const refresh = async (): Promise<void> => { setAccounts(await api.accounts.list()) }
  useEffect(() => { void run(async () => { setServices(await api.accounts.services()); await refresh() }) }, [])
  const signIn = (work: () => Promise<unknown>) => run(async () => {
    setSigningIn(true)
    try { await work(); setLabel('') } finally { setSigningIn(false) }
    await refresh()
  })
  const nameOf = (a: Account): string => services.find((s) => s.id === a.service)?.name ?? a.service

  return (
    <>
      <h1>Accounts</h1>
      <ProblemNote problem={problem} />
      {accounts.length > 0 && (
        <ul className="rows">
          {accounts.map((a) => (
            <li key={a.id}>
              <div className="row-main"><strong>{a.label}</strong><span className="note">{nameOf(a)}</span></div>
              {removing === a.id
                ? <>
                    <span>Files you already copied stay where they are.</span>
                    <button onClick={() => { setRemoving(null) }}>Keep</button>
                    <button className="danger" onClick={() => void run(async () => { await api.accounts.remove(a.id); setRemoving(null); await refresh() })}>Remove account</button>
                  </>
                : <>
                    {a.status === 'needsSignIn' && <button className="primary" disabled={busy} onClick={() => void signIn(() => api.accounts.reconnect(a.id))}>Sign in again</button>}
                    <button aria-label={`Remove ${a.label}`} disabled={busy} onClick={() => { setRemoving(a.id) }}>Remove</button>
                  </>}
            </li>
          ))}
        </ul>
      )}

      <h2>Connect an account</h2>
      {signingIn
        ? <div className="notice notice-info" role="status">
            <p>Finish signing in with your browser. This screen updates when you're done.</p>
            <button onClick={() => void api.accounts.cancelConnect()}>Cancel sign-in</button>
          </div>
        : <>
            <label className="field">Name for this account
              <input type="text" value={label} maxLength={60} placeholder="Community drive" onChange={(e) => { setLabel(e.target.value) }} />
            </label>
            <div className="buttons">
              {services.map((s) => (
                <button key={s.id} className="primary" disabled={busy || !s.registered}
                  onClick={() => void signIn(() => api.accounts.connect(s.id, label.trim() || s.name))}>Connect {s.name}</button>
              ))}
            </div>
            {services.some((s) => !s.registered) &&
              <p className="note">{services.filter((s) => !s.registered).map((s) => s.name).join(' and ')} can't be used until this copy of {APP_NAME} is set up for it.</p>}
            <p className="quiet">You sign in on the service's own page. {APP_NAME} never sees your password and never changes your online files.</p>
          </>}
    </>
  )
}
