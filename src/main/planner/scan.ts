import type { Selected, SourceEntry } from '../../shared/types'
import type { EngineClient } from '../engine/client'
import type { Provider } from '../providers'
import { classify, friendlyMessage } from '../transfer/errors'
import { rawText, UserError } from '../user-error'

/** Something found at the source. With an error, the entry couldn't be read. */
export interface Scanned {
  entry: SourceEntry
  /** Folders above it, from the top down. */
  parents: SourceEntry[]
  error?: string
}

const FOLDERS_AT_ONCE = 6
/** Identifies an item by its place in the tree. Names alone aren't unique in Google Drive. */
export const chain = (parents: SourceEntry[], entry?: SourceEntry): string =>
  [...parents, ...(entry ? [entry] : [])].map((e) => e.key).join('\n')

export async function* scan(
  provider: Provider, client: EngineClient, selection: Selected[], signal: AbortSignal, onProgress: (found: number) => void
): AsyncIterable<Scanned> {
  const seen = new Set<string>()
  const queue: Selected[] = []
  const add = (found: Selected): Scanned | null => {
    const place = chain(found.parents, found.entry)
    if (seen.has(place)) return null
    seen.add(place)
    if (found.entry.kind !== 'folder') return found
    if (found.parents.some((p) => p.key === found.entry.key)) {
      return { ...found, error: 'This shortcut leads back to a folder that contains it.' }
    }
    queue.push(found)
    return found
  }

  async function open(at: Selected): Promise<Scanned[]> {
    const parents = [...at.parents, at.entry]
    let children: SourceEntry[]
    try {
      children = await provider.list(client, at.entry, signal)
    } catch (e) {
      signal.throwIfAborted()
      if (classify(e).kind !== 'item') throw new UserError(friendlyMessage(e), rawText(e))
      return [{ ...at, error: "This folder couldn't be opened." }]
    }
    return children.map((entry) => add({ entry, parents })).filter((found) => found !== null)
  }

  /** A chosen file may have been edited since it was listed, so it is looked up again in its folder. */
  const listed = new Map<string, Promise<SourceEntry[]>>()
  async function lookAgain(picked: Selected): Promise<Scanned> {
    const folder = picked.parents.at(-1)
    if (picked.entry.kind === 'folder' || !folder) return picked
    const place = chain(picked.parents)
    const listing = listed.get(place) ?? provider.list(client, folder, signal)
    listed.set(place, listing)
    try {
      const entry = (await listing).find((e) => e.key === picked.entry.key)
      return entry ? { ...picked, entry } : { ...picked, error: 'It was moved or deleted at the source.' }
    } catch (e) {
      signal.throwIfAborted()
      if (classify(e).kind !== 'item') throw new UserError(friendlyMessage(e), rawText(e))
      return { ...picked, error: friendlyMessage(e) }
    }
  }

  let count = 0
  for (const picked of selection) {
    const fresh = await lookAgain(picked)
    const found = fresh.error ? fresh : add(fresh)
    if (found) { count++; yield found }
  }
  while (queue.length > 0) {
    signal.throwIfAborted()
    const batches = await Promise.all(queue.splice(0, FOLDERS_AT_ONCE).map(open))
    for (const found of batches.flat()) { count++; yield found }
    onProgress(count)
  }
  signal.throwIfAborted()
}
