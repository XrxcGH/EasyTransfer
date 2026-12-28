import { access, mkdir, readdir, rm, stat, utimes } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import type { Format, PauseReason, PlannedItem, PlannedOutput } from '../../shared/types'
import type { EngineClient } from '../engine/client'
import { claimNames, nameKey, PART_PREFIX, safeName, splitExtension, type Platform } from '../planner/names'
import type { Provider } from '../providers'
import type { CopyRecord } from '../store'
import { rawText } from '../user-error'
import { classify, friendlyMessage } from './errors'
import { place } from './place'
import { CheckFailed, verify } from './verify'

/** Something that stops the whole transfer rather than one item. */
export class TransferPaused extends Error {
  constructor(readonly reason: PauseReason) {
    super(reason)
    this.name = 'TransferPaused'
  }
}

export interface CopyContext {
  client: EngineClient
  provider: Provider
  destRoot: string
  /** Keeps this transfer's temporary files and progress apart from others. */
  tag: string
  platform: Platform
  signal: AbortSignal
  /** Saves the item and, when something was finished, its record, in one step. */
  commit(item: PlannedItem, record: CopyRecord | null): void
}

export const progressGroup = (tag: string, itemId: string): string => `${tag}-${itemId}`
const FORMAT_NAMES: Record<Format, string> = {
  original: 'original file', docx: 'Word file', xlsx: 'Excel file', pptx: 'PowerPoint file', svg: 'SVG file', pdf: 'PDF', html: 'HTML file'
}

async function checkDestination(destRoot: string): Promise<void> {
  try { await access(destRoot) } catch { throw new TransferPaused('destinationMissing') }
}

/** Copies one planned item. Throws only for problems that affect the whole transfer. */
export async function copyItem(context: CopyContext, planned: PlannedItem): Promise<PlannedItem> {
  const { client, provider, destRoot, signal, commit } = context
  let item: PlannedItem = { ...planned, state: 'copying', outputs: planned.outputs.map((o) => ({ ...o })) }
  const { entry } = item
  const recordOf = (o: PlannedOutput, size: number, mtimeMs: number): CopyRecord => ({
    service: provider.service, itemKey: entry.key, sourcePath: item.sourcePath, modified: entry.modified, hashes: entry.hashes,
    outputs: [{ format: o.format, relPath: o.relPath, size, mtimeMs }]
  })
  await checkDestination(destRoot)

  if (entry.kind === 'folder') {
    const output = item.outputs[0]!
    try {
      await mkdir(join(destRoot, output.relPath), { recursive: true })
    } catch (e) {
      await checkDestination(destRoot)
      item = { ...item, state: 'failed', outputs: [{ ...output, state: 'failed', error: friendlyMessage(e) }] }
      commit(item, null)
      return item
    }
    item = { ...item, state: 'copied', outputs: [{ ...output, state: 'copied' }] }
    commit(item, recordOf(output, 0, 0))
    return item
  }

  /**
   * Whether a file is this item's own finished copy, for example after a crash before the result was saved.
   * Without a fingerprint, it has to pass the same check and carry the original's date.
   */
  async function isOurs(file: string, output: PlannedOutput): Promise<boolean> {
    const check = await verify(client, file, entry, output.format, provider.hashType).catch(() => null)
    if (check === null || check === 'verified') return check !== null
    return Math.abs((await stat(file)).mtimeMs - Date.parse(entry.modified)) <= 2000 // exFAT keeps dates to two seconds
  }

  async function fetch(output: PlannedOutput): Promise<CopyRecord> {
    const folder = join(destRoot, dirname(output.relPath))
    const temp = join(folder, `${PART_PREFIX}${context.tag}-${item.id}-${output.format}.part`)
    try {
      await mkdir(folder, { recursive: true })
      await rm(temp, { force: true })
      const { method, params } = provider.fetchCall(entry, output.format, temp)
      const job = await client.startJob(method, params, progressGroup(context.tag, item.id))
      await client.waitJob(job, signal)
      output.check = await verify(client, temp, entry, output.format, provider.hashType)
      await utimes(temp, new Date(), new Date(entry.modified))
      signal.throwIfAborted()
      while (await place(temp, join(destRoot, output.relPath)) === 'nameTaken') {
        if (await isOurs(join(destRoot, output.relPath), output)) {
          await rm(temp)
          break
        }
        const taken = new Set((await readdir(folder)).map(nameKey))
        const safe = safeName(entry.name, context.platform).name
        const [base, extension] = output.format === 'original' ? splitExtension(safe) : [safe, `.${output.format}`]
        const name = claimNames(base, [extension], taken)[0]!
        output.relPath = posix.join(posix.dirname(output.relPath), name)
        item.notes = [...item.notes.filter((n) => !n.startsWith('Saved as')), `Saved as "${name}"`]
      }
      const { size, mtimeMs } = await stat(join(destRoot, output.relPath))
      return recordOf(output, size, mtimeMs)
    } catch (e) {
      await rm(temp, { force: true }).catch(() => {})
      throw e
    }
  }

  for (const output of item.outputs) {
    if (output.state === 'copied' || output.state === 'skipped') continue
    signal.throwIfAborted()
    try {
      const record = await fetch(output)
      Object.assign(output, { state: 'copied', error: null })
      commit(item, record)
    } catch (e) {
      if (signal.aborted) throw e
      await checkDestination(destRoot)
      if (!(e instanceof CheckFailed) && classify(e).kind !== 'item') throw e
      output.state = 'failed'
      output.check = null
      output.error = e instanceof CheckFailed
        ? 'It changed during the copy or arrived damaged. Use Copy again to fetch the latest version.' : friendlyMessage(e)
      item.details = [...(item.details ?? []), rawText(e)]
    }
  }

  const missing = item.outputs.filter((o) => o.state === 'failed')
  item.state = missing.length === 0 ? 'copied' : 'failed'
  item.notes = item.notes.filter((n) => !n.endsWith(' is missing.'))
  if (item.outputs.length > 1) item.notes.push(...missing.map((o) => `The ${FORMAT_NAMES[o.format]} is missing.`))
  commit(item, null)
  return item
}
