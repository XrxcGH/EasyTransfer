import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import { z, type ZodType } from 'zod'
import { SOURCE_URL } from '../shared/app-info'
import type { HistoryRow, Method, Mode, PlanResult, Reply } from '../shared/ipc'
import { METHODS, PAGE_SIZE } from '../shared/ipc'
import type { Account, GoogleFormats, LeaveOut, ScanSummary, Selected, SourceEntry, Transfer } from '../shared/types'
import type { Accounts } from './accounts'
import type { EngineClient } from './engine/client'
import type { Platform } from './planner/names'
import { buildPlan, defaultDestination, freeSpace } from './planner/plan'
import { scan } from './planner/scan'
import type { Provider, Providers } from './providers'
import { exportCsv, exportScan, summary } from './report'
import type { Store } from './store'
import { buildSurvey, type Survey } from './survey'
import { classify, friendlyMessage } from './transfer/errors'
import type { TransferRunner } from './transfer/runner'
import { hashLocal } from './transfer/verify'
import type { Updates } from './update'
import { rawText, UserError } from './user-error'

export interface ApiDeps {
  store: Store
  client(): EngineClient
  accounts: Accounts
  providers: Providers
  runner: TransferRunner
  updates: Pick<Updates, 'status' | 'check' | 'get' | 'setAutomatic'>
  platform: Platform
  chooseFolder(): Promise<string | null>
  chooseSaveFile(name: string): Promise<string | null>
  openPath(path: string): Promise<unknown>
  openExternal(url: string): Promise<void>
  onFound(count: number): void
  /** Starts the copying engine again if it stopped. */
  reviveEngine?(): Promise<void>
  setMode(mode: Mode): void
  /** Whether a location belongs to the account. Replaced only in whole-app tests. */
  ownsLocation?(accountId: string, fs: string): boolean
}

const text = z.string().max(4000)
const service = z.enum(['drive', 'dropbox', 'hidrive'])
const entrySchema: ZodType<SourceEntry> = z.object({
  key: text, name: text, kind: z.enum(['folder', 'file', 'googleDoc', 'paper', 'unsupported']),
  location: z.object({ fs: text, remote: text, id: text.nullable() }), size: z.number().nullable(), modified: text,
  hashes: z.record(z.string(), z.string()), mimeType: text, webUrl: text.nullable()
})
const selection = z.array(z.object({ entry: entrySchema, parents: z.array(entrySchema) }))
const leaveOut = z.object({ patterns: z.array(text).max(1000), types: z.array(text).max(1000) })
/** Every key from the top down, so it can be long. */
const place = z.string().max(100_000)
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/).nullable()
const querySchema = z.object({
  name: text, smallest: z.number().nullable(), largest: z.number().nullable(), after: day, before: day, type: text.nullable(), sort: z.enum(['size', 'name', 'newest'])
})
const planSchema = z.object({
  accountId: text, selection, folder: text, newFolder: z.boolean(),
  formats: z.object({ office: z.boolean(), pdf: z.boolean() }), leaveOut: leaveOut.optional()
})
const stateSchema = z.enum(['pending', 'copying', 'copied', 'skipped', 'unsupported', 'failed']).nullable()
/** What may follow an account's ID in a location. Anything else could redirect its sign-in. */
const OPTIONS = /^(:\/?|(,(show_all_gdocs=true|shared_with_me=true|(team_drive|root_folder_id)=[\w-]+))+:)$/
const csvName = (label: string, what: string, date: string): string => `${label.replace(/[<>:"/\\|?*]/g, '_')} ${what} ${date.slice(0, 10)}.csv`
const LINKS = new Set(['drive.google.com', 'docs.google.com', 'www.dropbox.com', 'hidrive.ionos.com'])

export function createApi(deps: ApiDeps): { dispatch(method: string, args: unknown): Promise<Reply> } {
  const { store, accounts, runner, client } = deps
  const chosen = new Set<string>()
  let planning: AbortController | null = null
  let connecting: AbortController | null = null
  async function signIn<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (connecting) throw new UserError('Another sign-in is already open.')
    connecting = new AbortController()
    try { await deps.reviveEngine?.(); return await work(connecting.signal) } finally { connecting = null }
  }
  const owns = deps.ownsLocation ?? ((id, fs) => fs.startsWith(id) && OPTIONS.test(fs.slice(id.length)))

  function accountOf(id: string): { account: Account; provider: Provider } {
    const account = store.accounts.list().find((a) => a.id === id)
    if (!account) throw new UserError('That account is no longer connected.')
    const provider = deps.providers[account.service]
    if (!provider) throw new UserError("This version of the app can't use that service.")
    return { account, provider }
  }
  function checkChosen(folder: string): void {
    if (!chosen.has(folder)) throw new UserError('Choose the destination folder again.')
  }
  const pausedFor = (id: string): Transfer[] => store.transfers.list().filter((t) => t.accountId === id && t.state === 'paused')
  function checkLocations(id: string, entries: SourceEntry[]): void {
    if (entries.some((e) => !owns(id, e.location.fs))) throw new UserError('That item belongs to a different account.')
  }
  /** Runs something that uses an account, and notices if its sign-in has expired. */
  async function using<T>(id: string, work: () => Promise<T>): Promise<T> {
    try { await deps.reviveEngine?.(); return await work() } catch (e) {
      const verdict = classify(e)
      if (verdict.kind === 'pause' && verdict.reason === 'signIn') accounts.markNeedsSignIn(id)
      throw e
    }
  }

  /** Runs one plan or scan at a time. Starting another cancels the one before. */
  async function alone<T>(work: (mine: AbortController) => Promise<T>): Promise<T> {
    planning?.abort()
    const mine = planning = new AbortController()
    try { return await work(mine) } catch (e) {
      if (mine.signal.aborted) throw new UserError('Canceled.')
      throw e
    } finally {
      if (planning === mine) planning = null
    }
  }

  async function plan(accountId: string, selection: Selected[], destRoot: string, formats: GoogleFormats, skip?: LeaveOut): Promise<PlanResult> {
    const { account, provider } = accountOf(accountId)
    return alone(async (mine) => {
      const { items, summary: totals } = await using(accountId, () => buildPlan({
        scanned: scan(provider, client, selection, mine.signal, deps.onFound, accountId, deps.reviveEngine), provider, destRoot, formats, ...(skip && { leaveOut: skip }), platform: deps.platform,
        records: store.records, hashLocal: (path, type) => hashLocal(client(), path, type)
      }))
      mine.signal.throwIfAborted()
      store.transfers.removeDrafts()
      const transferId = randomUUID()
      store.transfers.create({
        id: transferId, accountId, accountLabel: account.label, selection, destRoot, formats, ...(skip && { leaveOut: skip }), state: 'planned', pauseReason: null,
        createdAt: new Date().toISOString()
      }, items)
      return { transferId, destRoot, summary: totals }
    })
  }

  let latest: { accountId: string; survey: Survey } | null = null
  function surveyOf(accountId: string): Survey {
    if (latest?.accountId !== accountId) throw new UserError('Scan this account first.')
    return latest.survey
  }
  function survey(accountId: string, chosenItems: Selected[]): Promise<ScanSummary> {
    const { provider } = accountOf(accountId)
    return alone(async (mine) => {
      const found = await using(accountId, async () => {
        const from = chosenItems.length > 0 ? chosenItems : (await provider.roots(client(), accountId)).map((entry) => ({ entry, parents: [] }))
        return buildSurvey(scan(provider, client, from, mine.signal, deps.onFound, accountId, deps.reviveEngine))
      })
      mine.signal.throwIfAborted()
      latest = { accountId, survey: found }
      return found.summary
    })
  }

  const handlers = {
    'accounts.services': on([], () => Object.values(deps.providers).filter((p): p is Provider => Boolean(p))
      .map((p) => ({ id: p.service, name: p.displayName, registered: p.registered }))),
    'accounts.list': on([], () => store.accounts.list()),
    'accounts.connect': on([service, text], (id, label) => signIn((signal) => accounts.connect(id, label, signal))),
    'accounts.cancelConnect': on([], () => { connecting?.abort() }),
    'accounts.reconnect': on([text], (id) => signIn((signal) => accounts.reconnect(id, signal))),
    'accounts.paused': on([text], (id) => pausedFor(id).length),
    'accounts.remove': on([text, z.boolean()], async (id, cancelPaused) => {
      await deps.reviveEngine?.()
      if (store.transfers.list().some((t) => t.accountId === id && t.state === 'running')) {
        throw new UserError('This account is being used by a copy. Pause or cancel it first.')
      }
      const paused = pausedFor(id)
      if (paused.length > 0 && !cancelPaused) {
        throw new UserError(`${paused.length === 1 ? '1 paused copy needs' : `${paused.length} paused copies need`} this account. Cancel ${paused.length === 1 ? 'it' : 'them'} first, or keep the account.`)
      }
      // A copy that waited for the internet may carry on at any moment.
      return accounts.remove(id, async () => {
        if (latest?.accountId === id) latest = null
        for (const t of store.transfers.list()) if (t.accountId === id && ['paused', 'running'].includes(t.state)) await runner.cancel(t.id)
      })
    }),
    'browse.roots': on([text], (id) => using(id, () => accountOf(id).provider.roots(client(), id))),
    'browse.list': on([text, entrySchema], (id, folder) => {
      checkLocations(id, [folder])
      return using(id, () => accountOf(id).provider.list(client(), folder))
    }),
    'browse.size': on([text, entrySchema], async (id, folder) => {
      checkLocations(id, [folder])
      const params = { fs: folder.location.fs + folder.location.remote }
      return client().call('operations/size', params, z.object({ bytes: z.number() })).then((r) => r.bytes, () => null)
    }),
    'plan.chooseFolder': on([], async () => {
      const folder = await deps.chooseFolder()
      if (folder) chosen.add(folder)
      return folder
    }),
    'plan.freeBytes': on([text], (folder) => { checkChosen(folder); return freeSpace(folder) }),
    'plan.create': on([planSchema], async (request) => {
      if (request.selection.length === 0) throw new UserError('Choose at least one file or folder.')
      if (!request.formats.office && !request.formats.pdf) throw new UserError('Choose at least one format for Google files.')
      checkChosen(request.folder)
      checkLocations(request.accountId, request.selection.flatMap((s) => [s.entry, ...s.parents]))
      const { account } = accountOf(request.accountId)
      const destRoot = request.newFolder ? defaultDestination(request.folder, account.label, new Date(), deps.platform) : request.folder
      return plan(request.accountId, request.selection, destRoot, request.formats, request.leaveOut)
    }),
    'plan.cancel': on([], () => { planning?.abort() }),
    'scan.start': on([text, selection], (id, items) => {
      checkLocations(id, items.flatMap((s) => [s.entry, ...s.parents]))
      return survey(id, items)
    }),
    'scan.discard': on([], () => { latest = null }),
    'scan.inside': on([text, place], (id, folder) => surveyOf(id).inside(folder)),
    'scan.files': on([text, querySchema, z.number().int().min(0)], (id, query, offset) => surveyOf(id).files(query, offset)),
    'scan.types': on([text], (id) => surveyOf(id).types()),
    'scan.duplicates': on([text, z.number().int().min(0)], (id, offset) => surveyOf(id).duplicates(offset)),
    'scan.sameFiles': on([text, z.number().int().min(0), z.number().int().min(0)], (id, group, offset) => surveyOf(id).sameFiles(group, offset)),
    'scan.total': on([text, z.array(place), leaveOut], (id, items, skip) => surveyOf(id).total(items, skip)),
    'scan.exportCsv': on([text], async (id) => {
      const found = surveyOf(id)
      const file = await deps.chooseSaveFile(csvName(accountOf(id).account.label, 'scan', new Date().toISOString()))
      if (!file) return false
      await exportScan(found, file)
      return true
    }),
    'transfers.start': on([text], (id) => runner.start(id)),
    'transfers.pause': on([], () => runner.pause()),
    'transfers.resume': on([text], (id) => runner.resume(id)),
    'transfers.cancel': on([text], (id) => runner.cancel(id)),
    'transfers.retryFailed': on([text], (id) => runner.retryFailed(id)),
    'transfers.copyAgain': on([text], async (id) => {
      const before = store.transfers.get(id)
      await access(before.destRoot).catch(() => {
        throw new UserError("The destination isn't available. Reconnect the drive, then try again.", before.destRoot)
      })
      return plan(before.accountId, before.selection, before.destRoot, before.formats, before.leaveOut)
    }),
    'transfers.history': on([], () => store.transfers.list().filter((t) => t.state !== 'planned').map((t): HistoryRow => ({
      id: t.id, accountId: t.accountId, accountLabel: t.accountLabel, destRoot: t.destRoot, createdAt: t.createdAt, state: t.state, pauseReason: t.pauseReason,
      counts: store.transfers.counts(t.id)
    }))),
    'transfers.report': on([text], (id) => summary(store, id)),
    'transfers.items': on([text, z.number().int().min(0), stateSchema], (id, offset, state) =>
      store.transfers.items(id, { offset, limit: PAGE_SIZE, ...(state && { state }) })),
    'transfers.exportCsv': on([text], async (id) => {
      const t = store.transfers.get(id)
      const file = await deps.chooseSaveFile(csvName(t.accountLabel, 'report', t.createdAt))
      if (!file) return false
      await exportCsv(store, id, file)
      return true
    }),
    'transfers.openFolder': on([text], async (id) => { await deps.openPath(store.transfers.get(id).destRoot) }),
    'transfers.current': on([], () => runner.latest),
    'transfers.sizes': on([text], (id) => store.transfers.sizes(id)),
    openLink: on([text], async (link) => {
      const url = URL.parse(link)
      if (!url || (url.href !== SOURCE_URL && (url.protocol !== 'https:' || !LINKS.has(url.hostname) || url.username))) throw new UserError("That link can't be opened.")
      await deps.openExternal(url.href)
    }),
    setMode: on([z.enum(['dark', 'light'])], (mode) => { deps.setMode(mode) }),
    'updates.status': on([], () => deps.updates.status()),
    'updates.check': on([], () => deps.updates.check(true)),
    'updates.get': on([], () => deps.updates.get()),
    'updates.setAutomatic': on([z.boolean()], (automatic) => { deps.updates.setAutomatic(automatic) })
  } satisfies Record<Method, Handler>

  return {
    async dispatch(method, args) {
      try {
        if (!(METHODS as readonly string[]).includes(method)) throw new UserError('Unknown request.')
        const { schema, run } = handlers[method as Method] as Handler
        const parsed = schema.safeParse(args)
        if (!parsed.success) throw new UserError("That didn't work. Try again.", z.prettifyError(parsed.error))
        return { ok: true, value: await run(...parsed.data as never[]) }
      } catch (e) {
        return { ok: false, message: friendlyMessage(e, "That didn't work. Try again."), details: rawText(e) }
      }
    }
  }
}

interface Handler { schema: ZodType<unknown[]>; run(...args: never[]): unknown }
type Values<S extends ZodType[]> = { [K in keyof S]: z.infer<S[K]> }
function on<S extends ZodType[]>(schemas: [...S], run: (...args: Values<S>) => unknown): Handler {
  return { schema: z.tuple(schemas as unknown as [ZodType, ...ZodType[]]) as unknown as ZodType<unknown[]>, run: run as Handler['run'] }
}
