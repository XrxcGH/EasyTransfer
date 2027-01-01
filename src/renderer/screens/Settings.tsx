import { useEffect, useRef, useState } from 'react'
import { version } from '../../../package.json'
import { APP_NAME, SOURCE_URL } from '../../shared/app-info'
import type { Api, Mode, UpdateStatus } from '../../shared/ipc'
import type { Account } from '../../shared/types'
import { LICENSE, NOTICES, PRIVACY } from '../about-text'
import { AppMark, MakerMark } from '../components/Marks'
import { ProblemNote } from '../components/ProblemNote'
import { TextPage } from '../components/TextPage'
import { applyMode, savedMode } from '../theme'
import { useTask } from '../use-task'

const PAGES = { License: LICENSE, 'Third-party notices': NOTICES, Privacy: PRIVACY }
type Page = keyof typeof PAGES

function updateLine({ state, version }: UpdateStatus): string {
  switch (state) {
    case 'idle': return ''
    case 'checking': return 'Checking for updates...'
    case 'current': return 'You have the newest version.'
    case 'available': return `Version ${version} is available.`
    case 'downloading': return `Downloading version ${version}...`
    case 'ready': return `Version ${version} is ready. It installs when you close ${APP_NAME} with no copy running or paused.`
    case 'failed': return "Couldn't check for updates. Check your internet connection and try again."
    case 'downloadFailed': return `Couldn't download version ${version}. Choose Check for updates to try again.`
  }
}

interface Props {
  api: Api
  /** A new object each time the person chooses Settings, which closes an open page. */
  visit: object
  /** Goes up when the accounts change, because a sign-in can finish while this is open. */
  changes: number
  onAccounts(): void
  update: UpdateStatus | null
}
export function Settings({ api, visit, changes, onAccounts, update }: Props) {
  const [page, setPage] = useState<Page | null>(null)
  /** The button to go back to after a page closes. */
  const from = useRef<Page | null>(null)
  useEffect(() => { from.current = null; setPage(null) }, [visit])
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const { problem, run } = useTask()
  useEffect(() => { void run(async () => { setAccounts(await api.accounts.list()) }) }, [changes])
  const [mode, setMode] = useState(savedMode)
  const choice = (label: string, value: Mode) =>
    <label className="check"><input type="radio" name="mode" checked={mode === value} onChange={() => { setMode(value); applyMode(value, api) }} /> {label}</label>

  const link = (name: Page) =>
    <button ref={(button) => { if (button && from.current === name) { from.current = null; button.focus() } }} onClick={() => { from.current = name; setPage(name) }}>{name}</button>

  if (page) return <TextPage title={page} text={PAGES[page]} onBack={() => { setPage(null) }} />
  return (
    <>
      <h1>Settings</h1>
      <ProblemNote problem={problem} />
      {accounts && <section className="card">
        <h2 className="card-head">Accounts</h2>
        <div className="card-body">
          {accounts.length === 0 ? <p>No account is connected yet.</p>
            : <ul className="facts">{accounts.map((a) => <li key={a.id}>{a.label}{a.status === 'needsSignIn' && ' (sign in again)'}</li>)}</ul>}
          <button onClick={onAccounts}>{accounts.length === 0 ? 'Connect an account' : 'Change accounts'}</button>
        </div>
      </section>}
      <section className="card">
        <h2 className="card-head">Appearance</h2>
        <div className="card-body">
          <fieldset><legend>Mode</legend>
            {choice('Dark', 'dark')}
            {choice('Light', 'light')}
          </fieldset>
        </div>
      </section>
      {update && <section className="card">
        <h2 className="card-head">Updates</h2>
        <div className="card-body">
          {!update.supported ? <p>Updates work in the installed app only.</p> : <>
            <label className="check">
              <input type="checkbox" checked={update.automatic} onChange={(e) => { const on = e.target.checked; void run(() => api.updates.setAutomatic(on)) }} />
              {' '}{update.manual ? 'Check for updates automatically' : 'Update automatically'}
            </label>
            <p className="note">{update.manual
              ? `${APP_NAME} asks GitHub for new versions and tells you. You install them yourself.`
              : `${APP_NAME} asks GitHub for new versions, downloads them, and installs them when you close it. An update waits until paused copies are finished or canceled.`}</p>
            <p role="status">{updateLine(update)}</p>
            <div className="buttons">
              {update.state === 'available' && <button onClick={() => void run(() => api.updates.get())}>
                {update.manual ? `Download version ${update.version}` : 'Download update'}
              </button>}
              <button disabled={update.state === 'checking' || update.state === 'downloading'} onClick={() => void run(() => api.updates.check())}>Check for updates</button>
            </div>
          </>}
        </div>
      </section>}
      <section className="card">
        <h2 className="card-head">About {APP_NAME}</h2>
        <div className="card-body">
          <div className="about">
            <AppMark large />
            <div>
              <p className="about-name">{APP_NAME}</p>
              <p className="version">Version {version}</p>
            </div>
          </div>
          <p>Copies files and folders from your online drives to your computer.</p>
          <div className="buttons">
            {link('License')}
            {link('Third-party notices')}
            <button onClick={() => void run(() => api.openLink(SOURCE_URL))}>Source</button>
            {link('Privacy')}
          </div>
          <p>{APP_NAME} is open source under the Apache License 2.0. It uses rclone (MIT License) to copy files, and Electron, React, electron-updater, yauzl, and Zod (MIT License).</p>
          <p>The Hanken Grotesk typeface is under the SIL Open Font License 1.1. The full notices are in the app's licenses folder.</p>
          <p className="note">Google Drive, Dropbox, IONOS, and HiDrive are trademarks of their owners, who don't sponsor or endorse this app.</p>
          <MakerMark />
        </div>
      </section>
    </>
  )
}
