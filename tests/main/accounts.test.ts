import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { createAccounts } from '../../src/main/accounts'
import { EngineError, type EngineClient } from '../../src/main/engine/client'
import { createProviders } from '../../src/main/providers'
import { openStore, type Store } from '../../src/main/store'
import { UserError } from '../../src/main/user-error'
import { fakeClient } from '../helpers/fake-client'
import { tempDir } from '../helpers/engine'
import { transfer } from '../helpers/items'

const registration = { googleId: 'g', googleSecret: 's', dropboxKey: 'k', dropboxSecret: 's' }
let store: Store
beforeEach(() => { store = openStore(join(tempDir(), 'data.sqlite')) })
const never = new AbortController().signal

/** A client whose sign-in finishes, fails, or waits until it is stopped. */
function signingIn(outcome: 'ok' | 'waits' | Error, listing: () => unknown = () => ({ result: [], list: [] })) {
  const saved = new Set<string>()
  let stopped = false
  const base = fakeClient((method, params) => {
    if (method === 'config/listremotes') return { remotes: [...saved] }
    if (method === 'config/delete') { saved.delete(params.name as string); return {} }
    if (method === 'config/oauthstop') { stopped = true; return {} }
    return listing()
  })
  const jobs: { method: string; params: Record<string, unknown> }[] = []
  const client: EngineClient = {
    ...base,
    startJob(method, params) { jobs.push({ method, params: params as Record<string, unknown> }); return Promise.resolve(1) },
    async waitJob() {
      if (outcome instanceof Error) throw outcome
      while (outcome === 'waits' && !stopped) await new Promise((r) => setTimeout(r, 5))
      if (stopped) throw new EngineError(500, 'oauth authentication was canceled')
      saved.add(jobs.at(-1)!.params.name as string)
    },
    jobFinished: () => Promise.resolve(outcome !== 'waits' || stopped)
  }
  return { client, calls: base.calls, jobs, saved }
}
const accountsFor = (client: EngineClient, reg = registration, timeoutMs = 300_000) =>
  createAccounts({ client: () => client, store, providers: createProviders(reg), timeoutMs })

test('saves an account once it can be read', async () => {
  const s = signingIn('ok')
  const account = await accountsFor(s.client).connect('drive', ' Team files ', never)
  expect(account).toMatchObject({ service: 'drive', label: 'Team files', status: 'ok' })
  expect(store.accounts.list()).toEqual([account])
  expect(s.jobs[0]).toMatchObject({ method: 'config/create', params: { name: account.id, type: 'drive' } })
})

test('uses the service name when no label is given', async () => {
  expect((await accountsFor(signingIn('ok').client).connect('dropbox', '  ', never)).label).toBe('Dropbox')
})

test('leaves nothing behind when the account cannot be read', async () => {
  const s = signingIn('ok', () => { throw new EngineError(500, 'googleapi: Error 403: Google Drive API has not been used') })
  await expect(accountsFor(s.client).connect('drive', 'Team files', never)).rejects.toBeInstanceOf(UserError)
  expect(store.accounts.list()).toEqual([])
  expect(s.saved.size).toBe(0)
})

test('canceling stops the sign-in and leaves nothing behind', async () => {
  const s = signingIn('waits')
  const cancel = new AbortController()
  const connecting = accountsFor(s.client).connect('drive', 'Team files', cancel.signal)
  setTimeout(() => cancel.abort(), 20)
  await expect(connecting).rejects.toThrow('Sign-in was canceled.')
  expect(s.calls.some((c) => c.method === 'config/oauthstop')).toBe(true)
  expect(store.accounts.list()).toEqual([])
})

test('gives up after a while and explains what may have happened', async () => {
  const s = signingIn('waits')
  await expect(accountsFor(s.client, registration, 30).connect('drive', 'Team files', never)).rejects.toThrow(/administrator/)
})

test('explains a missing registration without opening a browser', async () => {
  const s = signingIn('ok')
  await expect(accountsFor(s.client, { ...registration, googleId: '' }).connect('drive', 'Team files', never))
    .rejects.toThrow("This copy of EasyTransfer isn't set up for Google Drive yet.")
  expect(s.jobs).toEqual([])
})

test('gives text for the administrator when the app is blocked', async () => {
  const s = signingIn(new EngineError(500, 'oauth2: "access_denied" "admin_policy_enforced"'))
  await expect(accountsFor(s.client).connect('drive', 'Team files', never)).rejects.toThrow(/administrator.*allow EasyTransfer/s)
})

test('a failed reconnect keeps the account', async () => {
  const s = signingIn('ok')
  const { id } = await accountsFor(s.client).connect('drive', 'Team files', never)
  await expect(accountsFor(signingIn(new EngineError(500, 'access_denied')).client).reconnect(id, never)).rejects.toThrow()
  expect(store.accounts.list()).toHaveLength(1)
})

test('removing forgets the sign-in but keeps history', async () => {
  const s = signingIn('ok')
  const accounts = accountsFor(s.client)
  const { id } = await accounts.connect('drive', 'Team files', never)
  store.transfers.create(transfer({ accountId: id }), [])
  await accounts.remove(id, () => Promise.resolve())
  expect(s.saved.size).toBe(0)
  expect(store.accounts.list()).toEqual([])
  expect(store.transfers.list()).toHaveLength(1)
})

test('nothing is canceled if the sign-in cannot be removed', async () => {
  const s = signingIn('ok')
  const accounts = accountsFor(s.client)
  const { id } = await accounts.connect('drive', 'Team files', never)
  const { call } = s.client
  s.client.call = (method, ...rest) => (method === 'config/delete' ? Promise.reject(new Error('engine stopped')) : call(method, ...rest))
  const cancelCopies = vi.fn(() => Promise.resolve())
  await expect(accounts.remove(id, cancelCopies)).rejects.toThrow()
  expect(cancelCopies).not.toHaveBeenCalled()
  expect(store.accounts.list()[0]).toMatchObject({ id, status: 'ok' })
})

test('the account stays, and can be removed again, if its copies cannot be canceled', async () => {
  const s = signingIn('ok')
  const accounts = accountsFor(s.client)
  const { id } = await accounts.connect('drive', 'Team files', never)
  await expect(accounts.remove(id, () => Promise.reject(new Error('disk')))).rejects.toThrow('disk')
  expect(store.accounts.list()[0]).toMatchObject({ id, status: 'needsSignIn' })
  await accounts.remove(id, () => Promise.resolve())
  expect(store.accounts.list()).toEqual([])
})

test('asks for a new sign-in when saved sign-ins are gone', async () => {
  store.accounts.save({ id: 'lost', service: 'drive', label: 'Team files', status: 'ok' })
  await accountsFor(signingIn('ok').client).refresh()
  expect(store.accounts.list()[0]?.status).toBe('needsSignIn')
})

test('allows one sign-in at a time', async () => {
  const s = signingIn('waits')
  const accounts = accountsFor(s.client)
  const cancel = new AbortController()
  const first = accounts.connect('drive', 'One', cancel.signal).catch(() => 'canceled')
  await vi.waitFor(() => { expect(s.jobs).toHaveLength(1) })
  await expect(accounts.connect('drive', 'Two', never)).rejects.toThrow('Another sign-in is already open.')
  cancel.abort()
  expect(await first).toBe('canceled')
})
