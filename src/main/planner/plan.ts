import { existsSync, readdirSync } from 'node:fs'
import { readdir, stat, statfs } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { leaver } from '../../shared/filters'
import type { Format, GoogleFormats, LeaveOut, PlannedItem, PlannedOutput, PlanSummary, SourceEntry } from '../../shared/types'
import type { Provider } from '../providers'
import type { CopyRecord, Store } from '../store'
import { claimNames, nameKey, safeName, splitExtension, type Platform } from './names'
import { chain, type Scanned } from './scan'

export interface PlanInput {
  scanned: AsyncIterable<Scanned>
  provider: Provider
  destRoot: string
  formats: GoogleFormats
  leaveOut?: LeaveOut
  platform: Platform
  records: Store['records']
  hashLocal(path: string, type: string): Promise<string>
}

interface Node { entry: SourceEntry; error?: string }
type RecordedOutput = CopyRecord['outputs'][number]

/** What one destination folder holds, plus the names already promised in this plan. */
interface Folder {
  relPath: string
  /** Actual names on disk, by name key. */
  existing: Map<string, { name: string; isFolder: boolean }>
  taken: Set<string>
}

const CLOCK_SLACK_MS = 2000 // some drives store times in two-second steps
const UNSUPPORTED = "This type of file can't be saved outside its own service."

async function readFolder(destRoot: string, relPath: string): Promise<Folder> {
  const found = await readdir(join(destRoot, relPath), { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return []
    throw e
  })
  const existing = new Map(found.map((f) => [nameKey(f.name), { name: f.name, isFolder: f.isDirectory() }]))
  return { relPath, existing, taken: new Set(existing.keys()) }
}

export async function freeSpace(path: string): Promise<number> {
  for (let at = path; ; at = dirname(at)) {
    try { const { bavail, bsize } = await statfs(at); return bavail * bsize } catch { if (dirname(at) === at) return 0 }
  }
}

const sameVersion = (record: CopyRecord, entry: SourceEntry): boolean =>
  record.modified === entry.modified && Object.entries(entry.hashes).every(([type, hash]) => (record.hashes[type] ?? hash) === hash)

export async function buildPlan(input: PlanInput): Promise<{ items: PlannedItem[]; summary: PlanSummary }> {
  const { provider, destRoot, records } = input
  const { service } = provider
  const isLeftOut = leaver(input.leaveOut ?? { patterns: [], types: [] })
  const children = new Map<string, Node[]>()
  const placed = new Set<string>()
  const problems: { scanned: Scanned }[] = []

  function place(entry: SourceEntry, parents: SourceEntry[]): void {
    const id = chain(parents, entry)
    if (placed.has(id)) return
    placed.add(id)
    if (parents.length > 0) place(parents.at(-1)!, parents.slice(0, -1))
    const siblings = children.get(chain(parents))
    if (siblings) siblings.push({ entry }); else children.set(chain(parents), [{ entry }])
  }
  for await (const found of input.scanned) {
    if (found.error) problems.push({ scanned: found }); else place(found.entry, found.parents)
  }

  const items: PlannedItem[] = []
  const summary: PlanSummary = {
    files: 0, folders: 0, knownBytes: 0, unknownSizes: 0, freeBytes: await freeSpace(destRoot), toCopy: 0, leftOut: 0, unchanged: 0,
    converted: 0, renamed: 0, unsupported: 0, unreadable: 0,
    unrecordedFilesPresent: !records.any(destRoot) && (await readdir(destRoot).catch(() => [])).length > 0
  }

  const add = (entry: SourceEntry, sourcePath: string, state: PlannedItem['state'], outputs: PlannedOutput[], notes: string[]): void => {
    items.push({ id: `i${items.length}`, entry, sourcePath, state, outputs, notes })
  }
  const output = (folder: Folder, name: string, format: Format, state: 'pending' | 'skipped'): PlannedOutput =>
    ({ format, relPath: posix.join(folder.relPath, name), state, check: null, error: null })

  /** Records of earlier copies of this item, made from the same place into this folder. Newest first. */
  const historyOf = (entry: SourceEntry, sourcePath: string, folder: Folder): CopyRecord[] =>
    records.find(destRoot, service, entry.key).filter((r) => r.sourcePath === sourcePath &&
      r.outputs.every((o) => nameKey(posix.dirname(posix.join('/', o.relPath))) === nameKey(posix.join('/', folder.relPath))))

  async function intact(o: RecordedOutput): Promise<boolean> {
    const s = await stat(join(destRoot, o.relPath)).catch(() => null)
    return s !== null && s.isFile() && s.size === o.size && Math.abs(s.mtimeMs - o.mtimeMs) <= CLOCK_SLACK_MS
  }

  /** Uses an earlier name if it's free, otherwise the first free number. */
  function claimAgain(earlier: string, base: string, extension: string, folder: Folder): string {
    if (folder.taken.has(nameKey(earlier))) return claimNames(base, [extension], folder.taken)[0]!
    folder.taken.add(nameKey(earlier))
    return earlier
  }

  function planFolder(entry: SourceEntry, sourcePath: string, folder: Folder, earlier: string | undefined, mergedInto: Set<string>): string {
    const safe = safeName(entry.name, input.platform)
    const wanted = earlier ?? safe.name
    const there = folder.existing.get(nameKey(wanted))
    let name: string
    let state: 'pending' | 'skipped' = 'pending'
    if (there?.isFolder && !mergedInto.has(nameKey(wanted))) {
      ({ name } = there)
      state = 'skipped'
    } else if (earlier !== undefined && !folder.taken.has(nameKey(wanted))) {
      name = wanted
      folder.taken.add(nameKey(wanted))
    } else {
      name = claimNames(safe.name, [''], folder.taken)[0]!
    }
    mergedInto.add(nameKey(name))
    const relPath = posix.join(folder.relPath, name)
    if (state === 'skipped' && earlier === undefined) {
      records.save(destRoot, { service, itemKey: entry.key, sourcePath, modified: entry.modified, hashes: {}, outputs: [{ format: 'original', relPath, size: 0, mtimeMs: 0 }] })
    }
    const changed = nameKey(name) !== nameKey(entry.name)
    if (changed) summary.renamed++
    if (state === 'pending') summary.toCopy++
    summary.folders++
    add(entry, sourcePath, state, [output(folder, name, 'original', state)], changed ? [`Saved as "${name}"`] : [])
    return relPath
  }

  async function planFile(entry: SourceEntry, sourcePath: string, folder: Folder, history: CopyRecord[]): Promise<void> {
    if (isLeftOut(entry)) {
      summary.leftOut++
      add(entry, sourcePath, 'skipped', [], ['Left out by your filter'])
      return
    }
    summary.files++
    const formats = provider.outputs(entry, input.formats)
    if (formats.length === 0) {
      summary.unsupported++
      add(entry, sourcePath, 'unsupported', [], [UNSUPPORTED])
      return
    }
    const converted = !formats.includes('original')
    const safe = safeName(entry.name, input.platform)
    const [base, extension] = converted ? [safe.name, ''] : splitExtension(safe.name)
    const extensionOf = (format: Format): string => (format === 'original' ? extension : `.${format}`)

    const current = history.filter((r) => sameVersion(r, entry)).flatMap((r) => r.outputs)
    const outputs: PlannedOutput[] = []
    if (current.length > 0) {
      for (const format of formats) {
        const before = current.find((o) => o.format === format)
        if (before && await intact(before)) {
          outputs.push(output(folder, posix.basename(before.relPath), format, 'skipped'))
          continue
        }
        // Missing or changed copies, and formats turned on later, keep the number of the rest of the set.
        const sibling = before ?? current[0]!
        const name = before ? posix.basename(before.relPath) : splitExtension(posix.basename(sibling.relPath))[0] + extensionOf(format)
        outputs.push(output(folder, claimAgain(name, base, extensionOf(format), folder), format, 'pending'))
      }
    } else {
      const there = folder.existing.get(nameKey(safe.name))
      const sourceHash = entry.hashes[provider.hashType]
      if (!converted && history.length === 0 && there && !there.isFolder && sourceHash && await matches(there.name)) {
        const relPath = posix.join(folder.relPath, there.name)
        const { size, mtimeMs } = await stat(join(destRoot, relPath))
        records.save(destRoot, { service, itemKey: entry.key, sourcePath, modified: entry.modified, hashes: entry.hashes, outputs: [{ format: 'original', relPath, size, mtimeMs }] })
        outputs.push(output(folder, there.name, 'original', 'skipped'))
      } else {
        claimNames(base, formats.map(extensionOf), folder.taken).forEach((name, n) => outputs.push(output(folder, name, formats[n]!, 'pending')))
      }
    }

    async function matches(name: string): Promise<boolean> {
      const path = join(destRoot, folder.relPath, name)
      const s = await stat(path).catch(() => null)
      if (!s || s.size !== entry.size) return false
      return (await input.hashLocal(path, provider.hashType).catch(() => '')) === entry.hashes[provider.hashType]
    }

    const notes: string[] = []
    const pending = outputs.filter((o) => o.state === 'pending')
    if (pending.length === 0) {
      summary.unchanged++
      notes.push('Already copied')
    } else {
      summary.toCopy++
      if (converted) { summary.converted++; summary.unknownSizes++ } else if (entry.size === null) summary.unknownSizes++
      else summary.knownBytes += entry.size
      const first = posix.basename(pending[0]!.relPath)
      const plain = converted ? entry.name + extensionOf(pending[0]!.format) : entry.name
      if (nameKey(first) !== nameKey(plain)) { summary.renamed++; notes.push(`Saved as "${first}"`) }
    }
    add(entry, sourcePath, pending.length === 0 ? 'skipped' : 'pending', outputs, notes)
  }

  async function walk(place: string, sourceDir: string, relPath: string): Promise<void> {
    const inside = children.get(place)
    if (!inside) return
    children.delete(place)
    // A fixed order gives same-named items the same numbers every time.
    // Ordinary files go before converted ones, so they keep their own names.
    const last = (e: SourceEntry): number => (e.kind === 'folder' || e.kind === 'file' ? 0 : 1)
    inside.sort((a, b) => last(a.entry) - last(b.entry) || compare(a.entry.name, b.entry.name) || compare(a.entry.key, b.entry.key))
    const folder = await readFolder(destRoot, relPath)
    const withHistory = inside.map(({ entry }) => {
      const sourcePath = posix.join(sourceDir, entry.name)
      return { entry, sourcePath, history: historyOf(entry, sourcePath, folder) }
    })
    // Known items first, so a new item can't take a name that belongs to an earlier copy.
    const ordered = [...withHistory.filter((i) => i.history.length > 0), ...withHistory.filter((i) => i.history.length === 0)]
    const mergedInto = new Set<string>()
    for (const { entry, sourcePath, history } of ordered) {
      if (entry.kind !== 'folder') { await planFile(entry, sourcePath, folder, history); continue }
      const earlier = history[0]?.outputs[0]?.relPath
      const into = planFolder(entry, sourcePath, folder, earlier && posix.basename(earlier), mergedInto)
      await walk(place ? `${place}\n${entry.key}` : entry.key, sourcePath, into)
    }
  }
  await walk('', '', '')

  for (const { scanned: { entry, parents, error } } of problems) {
    summary.unreadable++
    add(entry, [...parents, entry].map((e) => e.name).join('/'), 'failed', [], [error!])
  }
  return { items, summary }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function defaultDestination(parent: string, accountLabel: string, date: Date, platform: Platform): string {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
  const taken = new Set(existsSync(parent) ? readdirSync(parent).map(nameKey) : [])
  return join(parent, claimNames(safeName(`${accountLabel} ${day}`, platform).name, [''], taken)[0]!)
}
