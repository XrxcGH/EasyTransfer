import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { APP_NAME } from '../shared/app-info'
import type { Account, ServiceId } from '../shared/types'
import type { EngineClient } from './engine/client'
import type { Provider, Providers } from './providers'
import type { Store } from './store'
import { rawText, UserError } from './user-error'

export interface Accounts {
  connect(service: ServiceId, label: string, signal: AbortSignal): Promise<Account>
  reconnect(id: string, signal: AbortSignal): Promise<Account>
  remove(id: string): Promise<void>
  markNeedsSignIn(id: string): void
  /** Marks accounts whose saved sign-in has gone missing. */
  refresh(): Promise<void>
}

const names = z.object({ remotes: z.array(z.string()).nullable() })
const BLOCKED = /access_denied|admin_policy|not_authorized|unauthorized_client|org_internal|disabled_client/i

function explain(e: unknown, service: string): UserError {
  if (e instanceof UserError) return e
  const raw = rawText(e)
  if (BLOCKED.test(raw)) {
    return new UserError(`${service} didn't allow the sign-in, or it was canceled in the browser. If this is a work, school, or community account, send this to its administrator: ` +
      `"Please allow ${APP_NAME} to read files in ${service}. I use it to copy my own files."`, raw)
  }
  if (/address already in use|bind:/i.test(raw)) {
    return new UserError('Another program is using the sign-in connection. Close other copying apps and try again.', raw)
  }
  return new UserError(`${APP_NAME} couldn't connect to ${service}. Check your internet connection and try again.`, raw)
}

export function createAccounts(options: { client: () => EngineClient; store: Store; providers: Providers; timeoutMs?: number }): Accounts {
  const { client, store, providers, timeoutMs = 300_000 } = options
  let open = false

  function providerFor(service: ServiceId): Provider {
    const provider = providers[service]
    if (!provider?.registered) {
      throw new UserError(`This copy of ${APP_NAME} isn't set up for ${provider?.displayName ?? 'that service'} yet.`)
    }
    return provider
  }

  /** Opens the browser and waits. The sign-in page has to be stopped separately from the job. */
  async function signIn(method: string, params: object, provider: Provider, signal: AbortSignal): Promise<void> {
    if (open) throw new UserError('Another sign-in is already open.')
    open = true
    const timeout = AbortSignal.timeout(timeoutMs)
    const canceled = AbortSignal.any([signal, timeout])
    try {
      const job = await client().startJob(method, params, 'sign-in')
      let done = false
      const stop = async (): Promise<void> => {
        while (!done) {
          await client().call('config/oauthstop', {}, z.unknown()).catch(() => {})
          await new Promise((next) => setTimeout(next, 200))
        }
      }
      canceled.addEventListener('abort', () => void stop(), { once: true })
      if (canceled.aborted) void stop()
      try { await client().waitJob(job, new AbortController().signal) } finally { done = true }
      canceled.throwIfAborted()
    } catch (e) {
      if (signal.aborted) throw new UserError('Sign-in was canceled.', rawText(e))
      if (timeout.aborted) {
        throw new UserError(`Sign-in took too long, so it was stopped. If ${provider.displayName} said the app is blocked, ` +
          `ask your administrator to allow ${APP_NAME}.`, rawText(e))
      }
      throw e
    } finally {
      open = false
    }
  }

  function find(id: string): Account {
    const account = store.accounts.list().find((a) => a.id === id)
    if (!account) throw new UserError('That account is no longer connected.')
    return account
  }
  const forget = (id: string): Promise<unknown> => client().call('config/delete', { name: id }, z.unknown())

  return {
    async connect(service, label, signal) {
      const provider = providerFor(service)
      const id = `acct${randomBytes(8).toString('hex')}`
      try {
        await signIn('config/create', { name: id, ...provider.connectParams() }, provider, signal)
        await provider.roots(client(), id)
      } catch (e) {
        await forget(id).catch(() => {})
        throw explain(e, provider.displayName)
      }
      const account: Account = { id, service, label: label.trim() || provider.displayName, status: 'ok' }
      store.accounts.save(account)
      return account
    },
    async reconnect(id, signal) {
      const account = find(id)
      const provider = providerFor(account.service)
      const { type, parameters } = provider.connectParams()
      try {
        const { remotes } = await client().call('config/listremotes', {}, names)
        const exists = remotes?.includes(id) ?? false
        await signIn(exists ? 'config/update' : 'config/create', { name: id, parameters, ...(!exists && { type }) }, provider, signal)
        await provider.roots(client(), id)
      } catch (e) {
        throw explain(e, provider.displayName)
      }
      const updated: Account = { ...account, status: 'ok' }
      store.accounts.save(updated)
      return updated
    },
    async remove(id) {
      await forget(id)
      store.accounts.remove(id)
    },
    markNeedsSignIn(id) {
      const account = store.accounts.list().find((a) => a.id === id)
      if (account) store.accounts.save({ ...account, status: 'needsSignIn' })
    },
    async refresh() {
      const { remotes } = await client().call('config/listremotes', {}, names)
      for (const a of store.accounts.list()) if (!remotes?.includes(a.id)) store.accounts.save({ ...a, status: 'needsSignIn' })
    }
  }
}
