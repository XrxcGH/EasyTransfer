import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api, PlanResult } from '../../shared/ipc'
import type { Account } from '../../shared/types'
import { FileTree } from '../components/FileTree'
import { ProblemNote } from '../components/ProblemNote'
import { Scanning } from '../components/Waiting'
import type { Tree } from '../tree'
import { useTask } from '../use-task'

interface Props { api: Api; shown?: boolean; onPlanned(plan: PlanResult): void; onAccounts(): void }

export function Choose({ api, shown = true, onPlanned, onAccounts }: Props) {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [accountId, setAccountId] = useState('')
  const chosen = useRef(accountId) // the latest one, for a list that arrives late
  chosen.current = accountId
  const [tree, setTree] = useState<Tree | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [newFolder, setNewFolder] = useState(true)
  const [office, setOffice] = useState(true)
  const [pdf, setPdf] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [found, setFound] = useState(0)
  useEffect(() => api.plan.onFound(setFound), [api])
  const { busy, problem, run } = useTask()
  const change = useCallback((update: (tree: Tree | null) => Tree | null) => { setTree(update) }, [])

  useEffect(() => {
    // The accounts may have changed on another screen.
    if (!shown || scanning) return
    const load = async (): Promise<void> => {
      const all = await api.accounts.list()
      setAccounts(all)
      if (all.some((a) => a.id === chosen.current)) return
      setTree(null)
      setAccountId((all.find((a) => a.status === 'ok') ?? all[0])?.id ?? '')
    }
    // Only the first load may use run, which would clear a problem that nobody has seen yet.
    if (accounts) void load().catch(() => {}); else void run(load)
  }, [shown])

  if (!accounts) return <ProblemNote problem={problem} />
  const account = accounts.find((a) => a.id === accountId)
  if (!account) {
    return (
      <div className="empty">
        <h1>Copy files to this computer</h1>
        <p>Connect Google Drive, Dropbox, or HiDrive to choose what to copy.</p>
        <button className="primary" onClick={onAccounts}>Connect an account</button>
      </div>
    )
  }

  const review = () => run(async () => {
    setFound(0)
    setScanning(true)
    try {
      onPlanned(await api.plan.create({ accountId, selection: tree!.selection(), folder: folder!, newFolder, formats: { office, pdf } }))
    } finally { setScanning(false) }
  })
  return (
    <div className="choose">
      <section className="source">
        <h1>Choose what to copy</h1>
        <label className="field">Account
          <select value={accountId} disabled={busy} onChange={(e) => { setTree(null); setAccountId(e.target.value) }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        {account.status === 'needsSignIn'
          ? <div className="notice notice-warn"><p>This account needs you to sign in again.</p><button onClick={onAccounts}>Go to Accounts</button></div>
          : <FileTree key={accountId} api={api} accountId={accountId} tree={tree} onChange={change} />}
      </section>

      <section className="card destination">
        <h2 className="card-head">Copy to this computer</h2>
        <div className="card-body">
        {folder ? <p className="path">{folder}</p> : <p>Choose a folder or an external drive.</p>}
        <button disabled={busy} onClick={() => void run(async () => { const picked = await api.plan.chooseFolder(); if (picked) setFolder(picked) })}>
          {folder ? 'Change folder' : 'Choose folder'}
        </button>
        <label className="check"><input type="checkbox" checked={newFolder} onChange={(e) => { setNewFolder(e.target.checked) }} /> Make a new dated folder there</label>

        {account.service === 'drive' && <fieldset>
          <legend>Save Google files as</legend>
          <label className="check"><input type="checkbox" checked={office} disabled={!pdf} onChange={(e) => { setOffice(e.target.checked) }} /> Office files you can edit</label>
          <label className="check"><input type="checkbox" checked={pdf} disabled={!office} onChange={(e) => { setPdf(e.target.checked) }} /> PDF files that keep the exact look</label>
        </fieldset>}

        <ProblemNote problem={problem} />
        {scanning
          ? <Scanning api={api} found={found} />
          : <button className="primary" disabled={busy || !folder || !tree || tree.empty} onClick={() => void review()}>Review copy</button>}
        </div>
      </section>
    </div>
  )
}
