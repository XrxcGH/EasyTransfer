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
  /** Cancels the account's copies only once its sign-in is gone, because that is the step that can fail. */
  remove(id: string, cancelCopies: () => Promise<void>): Promise<void>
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
  const newId = (): string => `acct${randomBytes(8).toString('hex')}`

  /** Signs in under a new name, checks that files can be read, and says who it was, if the service does. */
  async function signInAs(id: string, provider: Provider, signal: AbortSignal): Promise<string | null> {
    await signIn('config/create', { name: id, ...provider.connectParams() }, provider, signal)
    await provider.roots(client(), id)
    const owner = await provider.whoIs(client(), id, signal).catch(() => null)
    if (signal.aborted) throw new UserError('Sign-in was canceled.')
    return owner
  }

  /** For accounts that were connected when the service couldn't say whose they were. */
  async function identify(id: string): Promise<void> {
    const provider = providerFor(find(id).service)
    await provider.roots(client(), id) // renews the sign-in if it has run out
    const owner = await provider.whoIs(client(), id, new AbortController().signal)
    store.accounts.save({ ...find(id), owner })
  }
  const forget = (id: string): Promise<unknown> => client().call('config/delete', { name: id }, z.unknown())

  return {
    async connect(service, label, signal) {
      const provider = providerFor(service)
      const id = newId()
      try {
        const owner = await signInAs(id, provider, signal)
        const account: Account = { id, service, label: label.trim() || provider.displayName, status: 'ok', ...(owner && { owner }) }
        store.accounts.save(account)
        return account
      } catch (e) {
        await forget(id).catch(() => {})
        throw explain(e, provider.displayName)
      }
    },
    /** Signs in beside the saved account first, so that a different person's sign-in never replaces it. */
    async reconnect(id, signal) {
      const account = find(id)
      const provider = providerFor(account.service)
      const trial = newId()
      try {
        const owner = await signInAs(trial, provider, signal)
        if (!owner || !account.owner) {
          throw new UserError(`${APP_NAME} couldn't check that this is the same ${provider.displayName} account, so nothing was changed. Try again, or connect it as a new account. Its paused copies can't move to the new account.`)
        }
        if (owner !== account.owner) {
          throw new UserError(`You signed in to a different ${provider.displayName} account, so nothing was changed. To use it too, connect it as a new account. ` +
            `To renew "${account.label}", choose the account you used before.`)
        }
        const { type, parameters } = provider.connectParams()
        const { token } = await client().call('config/get', { name: trial }, z.object({ token: z.string() }))
        const { remotes } = await client().call('config/listremotes', {}, names)
        const exists = remotes?.includes(id) ?? false
        signal.throwIfAborted()
        // The new sign-in comes with its token, so this must not open the browser again.
        await client().call(exists ? 'config/update' : 'config/create',
          { name: id, parameters: { ...parameters, token }, opt: { nonInteractive: true }, ...(!exists && { type }) }, z.unknown())
        await client().call('fscache/clear', {}, z.unknown())
      } catch (e) {
        if (signal.aborted) throw new UserError('Sign-in was canceled.', rawText(e))
        throw explain(e, provider.displayName)
      } finally {
        await forget(trial).catch(() => {})
      }
      const updated: Account = { ...account, status: 'ok' }
      store.accounts.save(updated)
      return updated
    },
    async remove(id, cancelCopies) {
      await forget(id)
      try { await cancelCopies() } catch (e) {
        store.accounts.save({ ...find(id), status: 'needsSignIn' })
        throw e
      }
      store.accounts.remove(id)
    },
    markNeedsSignIn(id) {
      const account = store.accounts.list().find((a) => a.id === id)
      if (account) store.accounts.save({ ...account, status: 'needsSignIn' })
    },
    async refresh() {
      const { remotes } = await client().call('config/listremotes', {}, names)
      const accounts = store.accounts.list()
      for (const a of accounts) if (!remotes?.includes(a.id)) store.accounts.save({ ...a, status: 'needsSignIn' })
      // A crash during a sign-in can leave one that belongs to no account.
      for (const name of remotes ?? []) if (!accounts.some((a) => a.id === name)) await forget(name)
      for (const a of store.accounts.list()) if (!a.owner && a.status === 'ok') void identify(a.id).catch(() => {}) // tried again next time
    }
  }
}
