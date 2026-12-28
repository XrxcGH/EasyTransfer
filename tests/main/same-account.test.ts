import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { createAccounts } from '../../src/main/accounts'
import type { EngineClient } from '../../src/main/engine/client'
import { createProviders } from '../../src/main/providers'
import { openStore, type Store } from '../../src/main/store'
import type { ServiceId } from '../../src/shared/types'
import { tempDir, testEngine } from '../helpers/engine'
import { fakeClient } from '../helpers/fake-client'

let store: Store
beforeEach(() => { store = openStore(join(tempDir(), 'data.sqlite')) })
afterEach(() => { vi.unstubAllGlobals() })
const never = new AbortController().signal

/** An engine that keeps sign-ins, and a service that knows whose they are. Each sign-in is for the next person. */
function setUp(...people: string[]) {
  const saved = new Map<string, Record<string, string>>()
  const signIn = (name: string): void => { saved.set(name, { token: JSON.stringify({ access_token: people.shift() }) }) }
  const base = fakeClient((method, params) => {
    const name = params.name as string
    if (method === 'config/listremotes') return { remotes: [...saved.keys()] }
    if (method === 'config/get') return saved.get(name) ?? {}
    if (method === 'config/delete') { saved.delete(name); return {} }
    if (method === 'config/create' || method === 'config/update') { saved.set(name, { ...saved.get(name), ...params.parameters as Record<string, string> }); return {} }
    return { result: [], list: [] }
  })
  const client: EngineClient = { ...base, startJob: async (_method, params) => { signIn((params as { name: string }).name); return 1 }, waitJob: async () => {} }
  const asked = vi.fn(async (url: string, init: RequestInit) => {
    const who = new Headers(init.headers).get('authorization')!.replace('Bearer ', '')
    if (who === 'unknown') return new Response('no', { status: 403 })
    return Response.json(url.includes('google') ? { user: { permissionId: who } } : url.includes('dropbox') ? { account_id: who } : { account: '1', alias: who })
  })
  vi.stubGlobal('fetch', asked)
  const accounts = createAccounts({ client: () => client, store, providers: createProviders({ googleId: 'g', googleSecret: 's', dropboxKey: 'k', dropboxSecret: 's' }) })
  const tokenOf = (id: string): string => (JSON.parse(saved.get(id)!.token!) as { access_token: string }).access_token
  return { accounts, saved, asked, calls: base.calls, signIn, tokenOf }
}

test.each<ServiceId>(['drive', 'dropbox', 'hidrive'])('%s: signing in again as the same person renews the account', async (service) => {
  const s = setUp('ann', 'ann')
  const { id } = await s.accounts.connect(service, 'Team', never)
  s.accounts.markNeedsSignIn(id)
  expect(await s.accounts.reconnect(id, never)).toMatchObject({ id, label: 'Team', status: 'ok' })
  expect([...s.saved.keys()]).toEqual([id])
  expect(s.calls.map((c) => c.method)).toContain('fscache/clear')
})

test.each<ServiceId>(['drive', 'dropbox', 'hidrive'])('%s: signing in again as someone else changes nothing', async (service) => {
  const s = setUp('ann', 'bob')
  const { id } = await s.accounts.connect(service, 'Team', never)
  s.accounts.markNeedsSignIn(id)
  const before = store.accounts.list()
  await expect(s.accounts.reconnect(id, never)).rejects.toThrow(/different .* account.*nothing was changed.*new account/s)
  expect(store.accounts.list()).toEqual(before)
  expect([...s.saved.keys()]).toEqual([id])
  expect(s.tokenOf(id)).toBe('ann')
})

test('a sign-in that cannot be identified is not guessed to be the same', async () => {
  const s = setUp('ann', 'unknown')
  const { id } = await s.accounts.connect('drive', 'Team', never)
  await expect(s.accounts.reconnect(id, never)).rejects.toThrow(/couldn't check/)
  expect([...s.saved.keys()]).toEqual([id])
  expect(s.tokenOf(id)).toBe('ann')
})

test('says that paused copies stay behind when the account cannot be checked', async () => {
  const s = setUp('unknown', 'ann')
  const { id } = await s.accounts.connect('drive', 'Team', never)
  await expect(s.accounts.reconnect(id, never)).rejects.toThrow("Its paused copies can't move to the new account.")
})

test('an account that was never identified is not guessed to be the same', async () => {
  const s = setUp('unknown', 'ann')
  const { id, status } = await s.accounts.connect('drive', 'Team', never)
  expect(status).toBe('ok')
  await expect(s.accounts.reconnect(id, never)).rejects.toThrow(/couldn't check/)
  expect(s.tokenOf(id)).toBe('unknown')
})

test('accounts connected earlier are identified while their sign-in still works', async () => {
  const s = setUp('ann', 'bob')
  s.signIn('acctold')
  store.accounts.save({ id: 'acctold', service: 'drive', label: 'Team', status: 'ok' })
  await s.accounts.refresh()
  await vi.waitFor(() => { expect(store.accounts.list()[0]).toMatchObject({ owner: 'ann' }) })
  await expect(s.accounts.reconnect('acctold', never)).rejects.toThrow(/different/)
})

test('a sign-in left over from a crash is removed', async () => {
  const s = setUp('ann', 'bob')
  const { id } = await s.accounts.connect('drive', 'Team', never)
  s.signIn('acctleft')
  await s.accounts.refresh()
  expect([...s.saved.keys()]).toEqual([id])
})

test('canceling while the account is being checked changes nothing', async () => {
  const s = setUp('ann', 'ann')
  const { id } = await s.accounts.connect('drive', 'Team', never)
  const cancel = new AbortController()
  s.asked.mockImplementation((_url, init) => new Promise((_done, fail) => { init.signal!.addEventListener('abort', () => { fail(new Error('aborted')) }); cancel.abort() }))
  await expect(s.accounts.reconnect(id, cancel.signal)).rejects.toThrow('Sign-in was canceled.')
  expect([...s.saved.keys()]).toEqual([id])
})

test('asks each service only who is signed in, and never puts the sign-in in an address', async () => {
  const s = setUp('ann', 'ann', 'ann')
  for (const service of ['drive', 'dropbox', 'hidrive'] as const) await s.accounts.connect(service, '', never)
  expect(s.asked.mock.calls.map(([url, init]) => `${init.method ?? 'GET'} ${url}`)).toEqual([
    'GET https://www.googleapis.com/drive/v3/about?fields=user(permissionId)', 'POST https://api.dropboxapi.com/2/users/get_current_account',
    'GET https://api.hidrive.strato.com/2.1/user/me?fields=account,alias'
  ])
})

test('the engine takes over a finished sign-in without opening a browser', async () => {
  const engine = await testEngine()
  try {
    const token = JSON.stringify({ access_token: 'made-up', token_type: 'Bearer', refresh_token: 'made-up', expiry: '2099-01-01T00:00:00Z' })
    for (const type of ['drive', 'dropbox', 'hidrive']) {
      for (const method of ['config/create', 'config/update']) {
        await engine.client.call(method, { name: type, type, parameters: { token }, opt: { nonInteractive: true } }, z.unknown(), AbortSignal.timeout(5000))
        expect(await engine.client.call('config/get', { name: type }, z.unknown())).toMatchObject({ token })
        await engine.client.call('config/update', { name: type, parameters: { token: '{}' }, opt: { nonInteractive: true } }, z.unknown())
      }
    }
  } finally { await engine.stop() }
})
