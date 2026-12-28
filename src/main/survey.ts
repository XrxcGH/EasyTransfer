import { setImmediate } from 'node:timers/promises'
import { PAGE_SIZE } from '../shared/ipc'
import { finder, leaver, typeOf } from '../shared/filters'
import type {
  DuplicateGroup, DuplicatePage, FilePage, FileQuery, LeaveOut, ScanFile, ScanRow, ScanSummary, ScanTotal, SourceEntry, TypeRow
} from '../shared/types'
import type { Scanned } from './planner/scan'

interface Node {
  entry: SourceEntry; parent: Node | null; children: Map<string, Node> | null
  bytes: number; files: number; unknownSizes: number; unreadable: boolean
  /** From orderOf. Prepared during the scan, because it takes longer than the sorting itself. */
  order: string
  /** Known only from the items inside it. */
  partial: boolean
}

/** Everything one scan found, kept in memory for quick questions. */
export interface Survey {
  summary: ScanSummary
  /** What is directly in a folder, largest first. An empty ID means the top. */
  inside(id: string): ScanRow[]
  files(query: FileQuery, offset: number): FilePage
  everyFile(): Iterable<ScanFile>
  types(): TypeRow[]
  duplicates(offset: number): DuplicatePage
  sameFiles(group: number, offset: number): ScanFile[]
  total(ids: string[], leaveOut: LeaveOut): ScanTotal
}

const GROUPS_PER_PAGE = 50
const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
/**
 * Text that puts names in the order people expect when compared letter by letter: accents and case don't matter, and 2
 * comes before 10, because each number starts with its length. Much faster than comparing names by language rules.
 */
function orderOf(name: string): string {
  const base = /[^\x20-\x7e]/.test(name) ? name.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : name
  return base.toLowerCase().replace(/\d+/g, (digits) => { const n = digits.replace(/^0+(?=.)/, ''); return String.fromCharCode(47 + Math.min(n.length, 40)) + n })
}
const PIECE = 4000
/** A merge sort that lets other work through after every few thousand items. */
async function sortInPieces<T>(items: T[], order: (a: T, b: T) => number): Promise<T[]> {
  let runs: T[][] = []
  for (let at = 0; at < items.length; at += PIECE) { runs.push(items.slice(at, at + PIECE).sort(order)); await setImmediate() }
  while (runs.length > 1) {
    const merged: T[][] = []
    for (let n = 0; n < runs.length; n += 2) {
      const [left, right = []] = [runs[n]!, runs[n + 1]]
      const both: T[] = []
      for (let l = 0, r = 0; l < left.length || r < right.length;) {
        both.push(r >= right.length || (l < left.length && order(left[l]!, right[r]!) <= 0) ? left[l++]! : right[r++]!)
        if (both.length % PIECE === 0) await setImmediate()
      }
      merged.push(both)
    }
    runs = merged
  }
  return runs[0] ?? []
}
const isFolder = (node: Node): boolean => node.entry.kind === 'folder'

function chainOf(node: Node): Node[] {
  const above: Node[] = []
  for (let n: Node | null = node; n; n = n.parent) above.unshift(n)
  return above
}
const idOf = (node: Node): string => chainOf(node).map((n) => n.entry.key).join('\n')
const asFile = (node: Node): ScanFile => ({ id: idOf(node), path: chainOf(node).map((n) => n.entry.name).join('/'), entry: node.entry })

export async function buildSurvey(scanned: AsyncIterable<Scanned>): Promise<Survey> {
  const top = new Map<string, Node>()
  const files: Node[] = []
  const summary: ScanSummary = { files: 0, folders: 0, bytes: 0, unknownSizes: 0, unreadable: 0 }

  function put(entry: SourceEntry, parent: Node | null): Node {
    const siblings = parent ? parent.children ??= new Map<string, Node>() : top
    const known = siblings.get(entry.key)
    if (known) return known
    const node: Node = { entry, parent, children: null, bytes: 0, files: 0, unknownSizes: 0, unreadable: false, order: entry.kind === 'folder' ? '' : orderOf(entry.name), partial: true }
    siblings.set(entry.key, node)
    if (isFolder(node)) { summary.folders++; return node }
    files.push(node)
    const [bytes, unknown] = [entry.size ?? 0, entry.size === null ? 1 : 0]
    for (const n of [node, ...chainOf(node).slice(0, -1)]) { n.bytes += bytes; n.files++; n.unknownSizes += unknown }
    summary.files++; summary.bytes += bytes; summary.unknownSizes += unknown
    return node
  }
  for await (const { entry, parents, error } of scanned) {
    let parent: Node | null = null
    for (const p of parents) parent = put(p, parent)
    const node = put(entry, parent)
    node.partial = false
    if (error) { node.unreadable = true; summary.unreadable++ }
  }

  const byName = await sortInPieces(files, (a, b) => compare(a.order, b.order) || compare(a.entry.name, b.entry.name))

  function find(id: string): Node | undefined {
    let at: Node | undefined
    for (const key of id.split('\n')) {
      at = (at ? at.children : top)?.get(key)
      if (!at) return undefined
    }
    return at
  }

  const SORTS: Record<'size' | 'newest', (a: Node, b: Node) => number> = {
    size: (a, b) => b.bytes - a.bytes || compare(a.entry.name, b.entry.name),
    newest: (a, b) => compare(b.entry.modified, a.entry.modified)
  }
  function select(query: FileQuery): Node[] {
    const finds = finder(query.name)
    const day = (date: string | null): number | null => (date ? new Date(`${date}T00:00:00`).getTime() : null)
    const [after, before] = [day(query.after), day(query.before)]
    const found = (query.sort === 'name' ? byName : files).filter(({ entry }) => {
      if (query.smallest !== null && (entry.size === null || entry.size < query.smallest)) return false
      if (query.largest !== null && (entry.size === null || entry.size > query.largest)) return false
      if (after !== null && Date.parse(entry.modified) < after) return false
      if (before !== null && Date.parse(entry.modified) >= before) return false
      return (!query.type || typeOf(entry) === query.type) && (!query.name || finds(entry.name))
    })
    return query.sort === 'name' ? found : found.sort(SORTS[query.sort])
  }
  /** The latest answer, so the next page doesn't search again. */
  let latest: { query: string; found: Node[]; bytes: number } | null = null

  let groups: { certain: boolean; nodes: Node[] }[] | null = null
  function findGroups(): { certain: boolean; nodes: Node[] }[] {
    const same = new Map<string, Node[]>()
    for (const node of files) {
      const { size, hashes, name } = node.entry
      if (!size) continue
      const [hash] = Object.entries(hashes)
      const key = JSON.stringify(hash ? [size, ...hash] : [size, name.normalize('NFC').toLowerCase()])
      const others = same.get(key)
      if (others) others.push(node); else same.set(key, [node])
    }
    const extra = (g: { nodes: Node[] }): number => g.nodes[0]!.bytes * (g.nodes.length - 1)
    return [...same.values()].filter((nodes) => nodes.length > 1)
      .map((nodes) => ({ certain: Object.keys(nodes[0]!.entry.hashes).length > 0, nodes })).sort((a, b) => extra(b) - extra(a))
  }

  return {
    summary,
    inside(id) {
      const from = id === '' ? top : find(id)?.children
      return [...from?.values() ?? []].sort(SORTS.size)
        .map((n) => ({ id: idOf(n), entry: n.entry, bytes: n.bytes, files: n.files, unknownSizes: n.unknownSizes, unreadable: n.unreadable, partial: n.partial }))
    },
    files(query, offset) {
      const key = JSON.stringify(query)
      if (latest?.query !== key) {
        const found = select(query)
        latest = { query: key, found, bytes: found.reduce((sum, n) => sum + n.bytes, 0) }
      }
      return { rows: latest.found.slice(offset, offset + PAGE_SIZE).map(asFile), total: latest.found.length, bytes: latest.bytes }
    },
    * everyFile() { for (const node of files) yield asFile(node) },
    types() {
      const rows = new Map<string, TypeRow>()
      for (const node of files) {
        const type = typeOf(node.entry)
        const row = rows.get(type) ?? { type, files: 0, bytes: 0 }
        rows.set(type, { type, files: row.files + 1, bytes: row.bytes + node.bytes })
      }
      return [...rows.values()].sort((a, b) => b.bytes - a.bytes || b.files - a.files)
    },
    duplicates(offset) {
      groups ??= findGroups()
      const page = groups.slice(offset, offset + GROUPS_PER_PAGE)
        .map((g): DuplicateGroup => ({ size: g.nodes[0]!.bytes, count: g.nodes.length, certain: g.certain, files: g.nodes.slice(0, PAGE_SIZE).map(asFile) }))
      const spare = groups.filter((g) => g.certain).reduce((sum, g) => sum + g.nodes[0]!.bytes * (g.nodes.length - 1), 0)
      return { groups: page, total: groups.length, spare }
    },
    sameFiles: (group, offset) => (groups ??= findGroups())[group]?.nodes.slice(offset, offset + PAGE_SIZE).map(asFile) ?? [],
    total(ids, leaveOut) {
      const isLeftOut = leaver(leaveOut)
      const sum: ScanTotal = { files: 0, bytes: 0, unknownSizes: 0, missing: 0 }
      for (const id of ids) {
        const start = find(id)
        if (!start) { sum.missing++; continue }
        const queue = [start]
        for (let node = queue.pop(); node; node = queue.pop()) {
          if (node.partial || node.unreadable) sum.missing++
          if (node.children) for (const child of node.children.values()) queue.push(child)
          if (isFolder(node) || isLeftOut(node.entry)) continue
          sum.files++; sum.bytes += node.bytes; sum.unknownSizes += node.unknownSizes
        }
      }
      return sum
    }
  }
}
