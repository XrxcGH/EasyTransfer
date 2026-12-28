import { useEffect, useState } from 'react'
import { version } from '../../../package.json'
import { APP_NAME } from '../../shared/app-info'
import type { Api } from '../../shared/ipc'
import type { Account } from '../../shared/types'
import { AppMark, Endorsement } from '../components/Marks'
import { ProblemNote } from '../components/ProblemNote'
import { applyTheme, savedTheme, type Look } from '../theme'
import { useTask } from '../use-task'

/** The number goes up when the accounts change, because a sign-in can finish while this is open. */
export function Settings({ api, changes, onAccounts }: { api: Api; changes: number; onAccounts(): void }) {
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const { problem, run } = useTask()
  useEffect(() => { void run(async () => { setAccounts(await api.accounts.list()) }) }, [changes])
  const [look, setLook] = useState(savedTheme)
  const change = (next: Look): void => { setLook(next); applyTheme(next, api) }
  const choice = (group: string, label: string, chosen: boolean, next: Look) =>
    <label className="check"><input type="radio" name={group} checked={chosen} onChange={() => { change(next) }} /> {label}</label>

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
          <fieldset><legend>Theme</legend>
            {choice('theme', 'Iris', look.theme === 'iris', { ...look, theme: 'iris' })}
            {choice('theme', 'Graphite', look.theme === 'graphite', { ...look, theme: 'graphite' })}
          </fieldset>
          <fieldset><legend>Mode</legend>
            {choice('mode', 'Dark', look.mode === 'dark', { ...look, mode: 'dark' })}
            {choice('mode', 'Light', look.mode === 'light', { ...look, mode: 'light' })}
          </fieldset>
        </div>
      </section>
      <section className="card">
        <h2 className="card-head">About {APP_NAME}</h2>
        <div className="card-body">
          <div className="about">
            <span className="about-tile"><AppMark /></span>
            <div>
              <p className="about-name">{APP_NAME}</p>
              <p>Copies files and folders from your online drives to your computer.</p>
              <p className="version">{version}</p>
            </div>
          </div>
          <p>{APP_NAME} is open source under the Apache License 2.0. It uses rclone (MIT License) to copy files, and Electron, React, yauzl, and Zod (MIT License).</p>
          <p>The Archivo, Inter, and Spline Sans Mono typefaces are under the SIL Open Font License 1.1. The full notices are in the app's licenses folder.</p>
          <p className="note">Google Drive, Dropbox, IONOS, and HiDrive are trademarks of their owners, who don't sponsor or endorse this app.</p>
        </div>
      </section>
      <Endorsement api={api} />
    </>
  )
}
