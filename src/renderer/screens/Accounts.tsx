import { useEffect, useState } from 'react'
import { APP_NAME } from '../../shared/app-info'
import type { Api, ServiceInfo } from '../../shared/ipc'
import type { Account } from '../../shared/types'
import { count } from '../format'
import { ProblemNote } from '../components/ProblemNote'
import { SigningIn } from '../components/Waiting'
import { useTask } from '../use-task'

export function Accounts({ api, shown = true, onChanged }: { api: Api; shown?: boolean; onChanged?(): void }) {
  const [services, setServices] = useState<ServiceInfo[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [label, setLabel] = useState('')
  const [removing, setRemoving] = useState<{ id: string; paused: number } | null>(null)
  const [signingIn, setSigningIn] = useState(false)
  const { busy, problem, run } = useTask()

  const refresh = async (): Promise<void> => { setAccounts(await api.accounts.list()); onChanged?.() }
  useEffect(() => { void run(async () => { setServices(await api.accounts.services()) }) }, [])
  useEffect(() => { if (shown) void refresh().catch(() => {}) }, [shown])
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
              {removing?.id === a.id
                ? <>
                    <p className="row-question">
                      {removing.paused > 0 && `${count(removing.paused, 'paused copy', 'paused copies')} from this account can't finish without it. `}
                      Files you already copied stay where they are.
                    </p>
                    <button onClick={() => { setRemoving(null) }}>Keep</button>
                    <button className="danger" disabled={busy} onClick={() => void run(async () => {
                      try { await api.accounts.remove(a.id, removing.paused > 0) } finally { setRemoving(null) }
                      await refresh()
                    })}>{removing.paused > 0 ? 'Cancel copies and remove account' : 'Remove account'}</button>
                  </>
                : <>
                    {a.status === 'needsSignIn' && <button className="primary" disabled={busy} onClick={() => void signIn(() => api.accounts.reconnect(a.id))}>Sign in again</button>}
                    <button aria-label={`Remove ${a.label}`} disabled={busy} onClick={() => void run(async () => { setRemoving({ id: a.id, paused: await api.accounts.paused(a.id) }) })}>Remove</button>
                  </>}
            </li>
          ))}
        </ul>
      )}

      <h2>Connect an account</h2>
      {signingIn
        ? <SigningIn api={api} />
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
