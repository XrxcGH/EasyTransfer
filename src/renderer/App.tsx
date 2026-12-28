import { useEffect, useState } from 'react'
import { APP_NAME } from '../shared/app-info'
import type { Api, PlanResult } from '../shared/ipc'
import type { Progress } from '../shared/types'
import { Accounts } from './screens/Accounts'
import { Choose } from './screens/Choose'
import { History } from './screens/History'
import { Review } from './screens/Review'
import { Settings } from './screens/Settings'
import { Transfer } from './screens/Transfer'
import { applyTheme, savedTheme } from './theme'
import { AppMark } from './components/Marks'
import { version } from '../../package.json'

type Screen = { name: 'choose' | 'history' | 'accounts' | 'settings' } | { name: 'review'; plan: PlanResult } | { name: 'transfer'; id: string }

export function App({ api }: { api: Api }) {
  const [screen, setScreen] = useState<Screen | null>(null)
  const [active, setActive] = useState<Progress | null>(null)

  useEffect(() => {
    // Go straight back to a copy that is running, or that was cut off when the app last closed.
    void (async () => {
      const now = await api.transfers.current()
      const id = now && (now.state === 'running' || now.state === 'paused') ? now.transferId
        : (await api.transfers.history()).find((r) => r.state === 'paused')?.id
      setScreen(id ? { name: 'transfer', id } : { name: 'choose' })
    })().catch(() => { setScreen({ name: 'choose' }) })
    return api.transfers.onProgress(setActive)
  }, [api])

  useEffect(() => { applyTheme(savedTheme(), api) }, [api])

  if (!screen) return null
  const planned = (plan: PlanResult): void => { setScreen({ name: 'review', plan }) }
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
        {unfinished && tab(unfinished.state === 'running' ? 'Copying now' : 'Paused copy',
          screen.name === 'transfer' && screen.id === unfinished.transferId, () => { open(unfinished.transferId) })}
        {tab('Past copies', screen.name === 'history', () => { setScreen({ name: 'history' }) })}
        <p className="nav-section-title">Setup</p>
        {tab('Accounts', screen.name === 'accounts', () => { setScreen({ name: 'accounts' }) })}
        {tab('Settings', screen.name === 'settings', () => { setScreen({ name: 'settings' }) })}
      </nav>
      <main className="page">
        {screen.name === 'choose' && <Choose api={api} onPlanned={planned} onAccounts={() => { setScreen({ name: 'accounts' }) }} />}
        {screen.name === 'review' && <Review key={screen.plan.transferId} api={api} plan={screen.plan} onStart={open} onBack={() => { setScreen({ name: 'choose' }) }} />}
        {screen.name === 'transfer' && <Transfer key={screen.id} api={api} id={screen.id} onPlanned={planned} />}
        {screen.name === 'history' && <History api={api} onOpen={open} onPlanned={planned} />}
        {screen.name === 'accounts' && <Accounts api={api} />}
        {screen.name === 'settings' && <Settings api={api} />}
      </main>
      </div>
      <footer className="statusbar">
        <span>{unfinished ? (unfinished.state === 'running' ? '● Copy: running' : '! Copy: paused') : '✓ Copy: ready'}</span>
        <span>v{version}</span>
      </footer>
    </div>
  )
}
