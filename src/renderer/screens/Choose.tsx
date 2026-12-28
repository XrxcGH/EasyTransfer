import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Api, PlanResult } from '../../shared/ipc'
import { parsePatterns } from '../../shared/filters'
import type { Account, LeaveOut, ScanSummary, ScanTotal, SourceEntry } from '../../shared/types'
import { FileTree } from '../components/FileTree'
import { ProblemNote } from '../components/ProblemNote'
import { DuplicatesTab, FilesTab, MapTab, NO_FILTERS, TypesTab } from '../components/ScanTabs'
import { Tabs } from '../components/Tabs'
import { Scanning } from '../components/Waiting'
import { bytes, count } from '../format'
import type { Tree } from '../tree'
import { useLater } from '../use-later'
import { useTask } from '../use-task'

const TABS = ['Folders', 'Files', 'Types', 'Duplicates', 'Map'] as const

interface Props { api: Api; shown?: boolean; onPlanned(plan: PlanResult): void; onAccounts(): void }

export function Choose({ api, shown = true, onPlanned, onAccounts }: Props) {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [accountId, setAccountId] = useState('')
  const chosen = useRef(accountId) // the latest one, for a list that arrives late
  chosen.current = accountId
  const [tree, setTree] = useState<Tree | null>(null)
  const [folder, setFolder] = useState<string | null>(null)
  const [free, setFree] = useState<number | null>(null)
  const [newFolder, setNewFolder] = useState(true)
  const [office, setOffice] = useState(true)
  const [pdf, setPdf] = useState(true)
  const [scanning, setScanning] = useState(false)
  const [found, setFound] = useState(0)
  useEffect(() => api.plan.onFound(setFound), [api])
  const [tab, setTab] = useState<(typeof TABS)[number]>('Folders')
  /** The number goes up with every scan, so the tabs start again. */
  const [scan, setScan] = useState<{ number: number; summary: ScanSummary } | null>(null)
  const [filters, setFilters] = useState(NO_FILTERS)
  const [patterns, setPatterns] = useState('')
  const [leftOutTypes, setLeftOutTypes] = useState<string[]>([])
  const leaveOut = useMemo<LeaveOut>(() => ({ patterns: parsePatterns(patterns), types: leftOutTypes }), [patterns, leftOutTypes])
  const [saved, setSaved] = useState(false)
  const { busy, problem, run } = useTask()
  const chosenTotal = useChosenTotal(api, accountId, scan?.number ?? 0, tree, leaveOut)
  const change = useCallback((update: (tree: Tree | null) => Tree | null) => { setTree(update) }, [])

  const pickAccount = (id: string): void => {
    setTree(null)
    setScan(null)
    setSaved(false)
    setFilters(NO_FILTERS)
    setAccountId(id)
    void api.scan.discard()
  }

  useEffect(() => {
    // The accounts may have changed on another screen.
    if (!shown || scanning) return
    const load = async (): Promise<void> => {
      const all = await api.accounts.list()
      setAccounts(all)
      if (all.some((a) => a.id === chosen.current)) return
      pickAccount((all.find((a) => a.status === 'ok') ?? all[0])?.id ?? '')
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

  const look = () => run(async () => {
    setFound(0)
    setScanning(true)
    setSaved(false)
    try {
      const summary = await api.scan.start(accountId, tree?.selection() ?? [])
      setScan((before) => ({ number: (before?.number ?? 0) + 1, summary }))
    } finally { setScanning(false) }
  })
  const toggleType = (name: string): void => { setLeftOutTypes((all) => (all.includes(name) ? all.filter((t) => t !== name) : [...all, name])) }
  /** Ticks an item from a scan list. The folders above it have to be read first, so that unticking one item can keep the rest. */
  const tick = (id: string) => run(async () => {
    const keys = id.split('\n')
    let known = tree!
    const read = new Map<string, SourceEntry[]>()
    for (let n = 1; n < keys.length; n++) {
      const folder = keys.slice(0, n).join('\n')
      if (!known.has(folder)) continue
      const seen = known.childrenOf(folder)?.map((child) => known.entry(child))
      const inside = seen ?? await api.browse.list(accountId, known.entry(folder))
      read.set(folder, inside) // also what was known before, because a refresh can forget it while this waits
      if (!seen) known = known.withChildren(folder, inside)
    }
    if (!known.has(id)) throw new Error('It was moved or deleted at the source. Scan again to update the list.')
    if (chosen.current !== accountId) return
    setTree((now) => { // it may have changed in the meantime
      let next = now
      for (const [folder, inside] of read) if (next?.has(folder) && !next.childrenOf(folder)) next = next.withChildren(folder, inside)
      return next?.has(id) ? next.toggle(id) : now
    })
  })
  const ticking = { tickOf: (id: string) => tree?.tick(id) ?? 'off', onTick: (id: string) => { if (!busy) void tick(id) } }

  const review = () => run(async () => {
    setFound(0)
    setScanning(true)
    try {
      onPlanned(await api.plan.create({ accountId, selection: tree!.selection(), folder: folder!, newFolder, formats: { office, pdf }, leaveOut }))
    } finally { setScanning(false) }
  })
  return (
    <div className="choose">
      <section className="source">
        <h1>Choose what to copy</h1>
        <label className="field">Account
          <select value={accountId} disabled={busy} onChange={(e) => { pickAccount(e.target.value) }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </label>
        {account.status === 'needsSignIn'
          ? <div className="notice notice-warn"><p>This account needs you to sign in again.</p><button onClick={onAccounts}>Go to Accounts</button></div>
          : <>
              <div className="scan-tools">
                {scanning ? <Scanning api={api} found={found} />
                  : <button disabled={busy || !tree} onClick={() => void look()}>{tree && !tree.empty ? 'Scan ticked items' : 'Scan whole account'}</button>}
                {scan && !scanning && <>
                  <span className="note">{count(scan.summary.files, 'file')}, {bytes(scan.summary.bytes)}
                    {scan.summary.unreadable > 0 && `. ${count(scan.summary.unreadable, 'folder')} couldn't be opened.`}</span>
                  <button className="link" disabled={busy} onClick={() => void run(async () => { setSaved(await api.scan.exportCsv(accountId)) })}>Export scan</button>
                  {saved && <span role="status">Scan saved.</span>}
                </>}
              </div>
              <Tabs<(typeof TABS)[number]> names={TABS} selected={tab} onSelect={setTab} label="Ways to look at the files">
                <div className="kept" hidden={tab !== 'Folders'}><FileTree key={accountId} api={api} accountId={accountId} tree={tree} scan={scan?.number ?? 0} onChange={change} /></div>
                {tab !== 'Folders' && !scan && <p>Scan this account to see {{ Files: 'its largest files', Types: 'its types of files', Duplicates: 'files it holds more than once', Map: 'what takes the most space' }[tab]}. A scan only looks, and downloads nothing.</p>}
                {scan && tab === 'Files' && <FilesTab key={scan.number} api={api} accountId={accountId} filters={filters} onFilters={setFilters} {...ticking} />}
                {scan && tab === 'Types' && <TypesTab key={scan.number} api={api} accountId={accountId} leftOut={leftOutTypes} onLeaveOut={toggleType} onShow={(t) => { setFilters({ ...NO_FILTERS, type: t }); setTab('Files') }} />}
                {scan && tab === 'Duplicates' && <DuplicatesTab key={scan.number} api={api} accountId={accountId} {...ticking} />}
                {scan && tab === 'Map' && <MapTab key={scan.number} api={api} accountId={accountId} />}
              </Tabs>
            </>}
      </section>

      <section className="card destination">
        <h2 className="card-head">Copy to this computer</h2>
        <div className="card-body">
        {folder ? <p className="path">{folder}</p> : <p>Choose a folder or an external drive.</p>}
        <button disabled={busy} onClick={() => void run(async () => { const picked = await api.plan.chooseFolder(); if (picked) { setFolder(picked); setFree(await api.plan.freeBytes(picked).catch(() => null)) } })}>
          {folder ? 'Change folder' : 'Choose folder'}
        </button>
        <label className="check"><input type="checkbox" checked={newFolder} onChange={(e) => { setNewFolder(e.target.checked) }} /> Make a new dated folder there</label>

        {account.service === 'drive' && <fieldset>
          <legend>Save Google files as</legend>
          <label className="check"><input type="checkbox" checked={office} disabled={!pdf} onChange={(e) => { setOffice(e.target.checked) }} /> Office files you can edit</label>
          <label className="check"><input type="checkbox" checked={pdf} disabled={!office} onChange={(e) => { setPdf(e.target.checked) }} /> PDF files that keep the exact look</label>
        </fieldset>}

        <label className="field">Leave out
          <input type="text" value={patterns} maxLength={1000} placeholder="*.tmp, *.bak" onChange={(e) => { setPatterns(e.target.value) }} />
        </label>
        {leftOutTypes.length > 0 && <ul className="chips" aria-label="Types left out">
          {leftOutTypes.map((t) => <li key={t}><button aria-label={`Include ${t} files`} onClick={() => { toggleType(t) }}>{t} <span aria-hidden="true">✕</span></button></li>)}
        </ul>}

        {chosenTotal && <div role="status">
          <p>{chosenTotal.unknownSizes + chosenTotal.missing > 0 ? 'At least ' : ''}{bytes(chosenTotal.bytes)} in {count(chosenTotal.files, 'file')}</p>
          {free !== null && (chosenTotal.bytes > free
            ? <p className="over">That is more than the {bytes(free)} free in this folder.</p>
            : <p className="note">{bytes(free)} free in this folder.</p>)}
        </div>}

        <ProblemNote problem={problem} />
        {!scanning && <button className="primary" disabled={busy || !folder || !tree || tree.empty} onClick={() => void review()}>Review copy</button>}
        </div>
      </section>
    </div>
  )
}

/** How much the ticked items add up to in the latest scan, without what is left out. */
function useChosenTotal(api: Api, accountId: string, scan: number, tree: Tree | null, leaveOut: LeaveOut): ScanTotal | null {
  const [total, setTotal] = useState<{ accountId: string; scan: number; sum: ScanTotal } | null>(null)
  const ids = tree?.tickedIds ?? []
  const key = JSON.stringify([accountId, scan, ids, leaveOut])
  const settled = useLater(key)
  useEffect(() => {
    if (scan === 0 || ids.length === 0 || settled !== key) return
    let here = true
    void api.scan.total(accountId, ids, leaveOut).then((sum) => { if (here) setTotal({ accountId, scan, sum }) }).catch(() => { if (here) setTotal(null) })
    return () => { here = false }
  }, [settled])
  return ids.length > 0 && total?.accountId === accountId && total.scan === scan ? total.sum : null
}
