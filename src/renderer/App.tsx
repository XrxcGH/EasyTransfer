import { useCallback, useEffect, useRef, useState } from 'react'
import { APP_NAME } from '../shared/app-info'
import type { Api, PlanResult, UpdateStatus } from '../shared/ipc'
import type { Progress } from '../shared/types'
import { Accounts } from './screens/Accounts'
import { Choose } from './screens/Choose'
import { History } from './screens/History'
import { Review } from './screens/Review'
import { Settings } from './screens/Settings'
import { Transfer } from './screens/Transfer'
import { applyMode, savedMode } from './theme'
import { useTask } from './use-task'
import { Kept } from './components/Kept'
import { AppMark } from './components/Marks'
import type { CopyAgain } from './components/Waiting'
import { version } from '../../package.json'

type Screen = { name: 'choose' | 'history' | 'accounts' | 'settings' } | { name: 'review'; plan: PlanResult } | { name: 'transfer'; id: string }

export function App({ api }: { api: Api }) {
  const [screen, setScreen] = useState<Screen | null>(null)
  const [active, setActive] = useState<Pick<Progress, 'transferId' | 'state'> | null>(null)
  /** A finished scan whose review hasn't been opened, because another screen was open. */
  const [ready, setReady] = useState<PlanResult | null>(null)
  /** Goes up when a copy starts, so the next one begins with nothing chosen. */
  const [round, setRound] = useState(0)
  const [accountChanges, setAccountChanges] = useState(0)
  const accountsChanged = useCallback(() => { setAccountChanges((n) => n + 1) }, [])
  const { busy, problem, run, clear } = useTask()
  const [againId, setAgainId] = useState<string | null>(null)
  const [found, setFound] = useState(0)
  useEffect(() => api.plan.onFound(setFound), [api])
  const current = useRef(screen)
  current.current = screen
  const findPaused = useCallback(async () => (await api.transfers.history()).find((r) => r.state === 'paused'), [api])

  useEffect(() => {
    // Go straight back to a copy that is running, or that was cut off when the app last closed.
    void (async () => {
      const now = await api.transfers.current()
      const paused = now && (now.state === 'running' || now.state === 'paused') ? null : await findPaused()
      const unfinished = paused ? { transferId: paused.id, state: paused.state } : now
      setActive((latest) => latest ?? unfinished)
      setScreen(unfinished && unfinished.state !== 'finished' && unfinished.state !== 'canceled' ? { name: 'transfer', id: unfinished.transferId } : { name: 'choose' })
    })().catch(() => { setScreen({ name: 'choose' }) })
    return api.transfers.onProgress((p) => {
      setActive(p)
      if (p.state !== 'finished' && p.state !== 'canceled') return
      // An earlier copy may still be paused.
      void findPaused().then((r) => { if (r) setActive((latest) => (latest === p ? { transferId: r.id, state: r.state } : latest)) }).catch(() => {})
    })
  }, [api, findPaused])

  useEffect(() => { applyMode(savedMode(), api) }, [api])

  const [update, setUpdate] = useState<UpdateStatus | null>(null)
  useEffect(() => {
    const stop = api.updates.onChange(setUpdate)
    void api.updates.status().then((s) => { setUpdate((latest) => latest ?? s) }).catch(() => {})
    return stop
  }, [api])

  if (!screen) return null
  const review = (plan: PlanResult): void => { setReady(null); setScreen({ name: 'review', plan }) }
  /** Opens the review, unless the person has moved to another screen since asking for it. */
  const plannedFrom = (asked: Screen) => (plan: PlanResult): void => {
    const now = current.current
    if (now?.name === asked.name && (now.name !== 'transfer' || asked.name !== 'transfer' || now.id === asked.id)) review(plan)
    else setReady(plan)
  }
  const again: CopyAgain = {
    id: againId, busy, found, problem, clear,
    start(id) {
      setAgainId(id)
      setFound(0)
      void run(async () => { plannedFrom(screen)(await api.transfers.copyAgain(id)) })
    }
  }
  const open = (id: string): void => { setScreen({ name: 'transfer', id }) }
  const unfinished = active && (active.state === 'running' || active.state === 'paused') ? active : null
  const tab = (label: string, selected: boolean, go: () => void) =>
    <button className="nav-item" aria-current={selected ? 'page' : undefined} onClick={go}>{label}</button>

  return (
    <div className="shell">
      <header className="titlebar"><AppMark /><span>{APP_NAME}</span></header>
      <div className="app">
      <nav className="nav" aria-label="Main">
        <p className="nav-section-title">Copy</p>
        {tab('New copy', screen.name === 'choose' || screen.name === 'review', () => { setScreen({ name: 'choose' }) })}
        {ready && tab('Ready to review', false, () => { review(ready) })}
        {unfinished && tab(unfinished.state === 'running' ? 'Copying now' : 'Paused copy',
          screen.name === 'transfer' && screen.id === unfinished.transferId, () => { open(unfinished.transferId) })}
        {tab('Past copies', screen.name === 'history', () => { setScreen({ name: 'history' }) })}
        <p className="nav-section-title">Setup</p>
        {tab('Accounts', screen.name === 'accounts', () => { setScreen({ name: 'accounts' }) })}
        {tab('Settings', screen.name === 'settings', () => { setScreen({ name: 'settings' }) })}
        {update?.manual && update.state === 'available' && tab('Update available', false, () => { setScreen({ name: 'settings' }) })}
      </nav>
      <main className="page">
        <Kept shown={screen.name === 'choose'}>
          <Choose key={round} api={api} shown={screen.name === 'choose'} onPlanned={plannedFrom({ name: 'choose' })} onAccounts={() => { setScreen({ name: 'accounts' }) }} />
        </Kept>
        {screen.name === 'review' && <Review key={screen.plan.transferId} api={api} plan={screen.plan} onStart={(id) => { setRound(round + 1); open(id) }} onBack={() => { setScreen({ name: 'choose' }) }} />}
        {screen.name === 'transfer' && <Transfer key={screen.id} api={api} id={screen.id} again={again} />}
        {screen.name === 'history' && <History api={api} again={again} onOpen={open} />}
        <Kept shown={screen.name === 'accounts'}><Accounts api={api} shown={screen.name === 'accounts'} onChanged={accountsChanged} /></Kept>
        {screen.name === 'settings' && <Settings api={api} visit={screen} update={update} changes={accountChanges} onAccounts={() => { setScreen({ name: 'accounts' }) }} />}
      </main>
      </div>
      <footer className="statusbar">
        <span>{unfinished ? (unfinished.state === 'running' ? '● Copy: running' : '! Copy: paused') : '✓ Copy: ready'}</span>
        <span>v{version}</span>
      </footer>
    </div>
  )
}
