import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Api } from '../../shared/ipc'
import type { ScanRow, SourceEntry } from '../../shared/types'
import { bytes, count } from '../format'
import { Tree } from '../tree'
import { useTask } from '../use-task'
import { ProblemNote } from './ProblemNote'
import { Share } from './ScanTabs'

const SIZES_AT_ONCE = 2
const ARIA = { on: 'true', off: 'false', part: 'mixed' } as const

type Sort = 'name' | 'size' | 'newest'
interface Props {
  api: Api; accountId: string; tree: Tree | null
  /** Changes with every scan. 0 means there is none. */
  scan?: number
  onChange(change: (tree: Tree | null) => Tree | null): void
}

export function FileTree({ api, accountId, tree, scan = 0, onChange: onChangeHere }: Props) {
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  /** An answer can arrive after the person has moved to another account, whose files it must not replace. */
  const onChange: Props['onChange'] = (change) => { if (here.current) onChangeHere(change) }
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const [loading, setLoading] = useState<ReadonlySet<string>>(new Set())
  const [refreshing, setRefreshing] = useState(false)
  const [focused, setFocused] = useState<string | null>(null)
  const { problem, run } = useTask()
  const { sizes, measure, forget } = useFolderSizes(api, accountId)
  const list = useRef<HTMLDivElement>(null)

  useEffect(() => { void run(async () => { const roots = await api.browse.roots(accountId); onChange(() => Tree.of(roots)) }) }, [accountId])

  const [sort, setSort] = useState<Sort>('name')
  const scanned = useScanRows(api, accountId, scan, open)
  /** Nothing for folders the scan only saw a part of. */
  const known = (id: string): ScanRow | undefined => { const row = scanned.get(id); return row?.partial || row?.unreadable ? undefined : row }
  const sizeOf = (id: string): number => known(id)?.bytes ?? tree!.entry(id).size ?? sizes.get(id) ?? -1
  const sorted = (ids: readonly string[]): readonly string[] => {
    if (sort === 'name') return ids // the services list by name
    const newest = (id: string): number => Date.parse(tree!.entry(id).modified) || 0
    return ids.toSorted(sort === 'size' ? (a, b) => sizeOf(b) - sizeOf(a) : (a, b) => newest(b) - newest(a))
  }
  /** What a folder's items add up to, if the scan knows all of them. */
  const wholeOf = (parent: string): number | null => (tree?.childrenOf(parent) ?? []).reduce<number | null>((sum, id) => {
    const row = known(id)
    return sum === null || !row ? null : sum + row.bytes
  }, 0)

  const rows: { id: string; level: number; whole: number | null }[] = []
  const collect = (parent: string, level: number): void => {
    const whole = wholeOf(parent)
    for (const id of sorted(tree?.childrenOf(parent) ?? [])) {
      rows.push({ id, level, whole })
      if (open.has(id)) collect(id, level + 1)
    }
  }
  collect('', 1)
  const current = rows.some((r) => r.id === focused) ? focused : rows[0]?.id ?? null

  const move = (id: string | undefined): void => {
    if (!id) return
    setFocused(id)
    list.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`)?.focus()
  }
  const expand = (id: string): void => {
    if (!tree || refreshing || loading.has(id)) return
    const show = (): void => { setOpen((s) => new Set(s).add(id)) }
    if (tree.childrenOf(id)) { show(); return }
    setLoading((s) => new Set(s).add(id))
    void run(async () => {
      try {
        const children = await api.browse.list(accountId, tree.entry(id))
        onChange((t) => t && t.withChildren(id, children))
        show()
        for (const child of children) if (child.kind === 'folder') measure(`${id}\n${child.key}`, child)
      } finally {
        setLoading((s) => { const next = new Set(s); next.delete(id); return next })
      }
    })
  }
  /** Reads the account's top level and every open folder again. */
  const refresh = () => run(async () => {
    setRefreshing(true)
    try {
      const lists = new Map<string, SourceEntry[]>()
      const folders: [string, SourceEntry][] = []
      const add = async (parent: string, entries: SourceEntry[]): Promise<void> => {
        lists.set(parent, entries)
        await Promise.all(entries.map(async (entry) => {
          const id = parent ? `${parent}\n${entry.key}` : entry.key
          if (entry.kind !== 'folder') return
          if (parent) folders.push([id, entry])
          if (open.has(id)) await add(id, await api.browse.list(accountId, entry))
        }))
      }
      await add('', await api.browse.roots(accountId))
      onChange((t) => t && t.refreshed(lists))
      setOpen((s) => new Set([...s].filter((id) => lists.has(id)))) // the others have nothing to show until they are read again
      forget()
      for (const [id, folder] of folders) measure(id, folder)
    } finally { setRefreshing(false) }
  })
  const collapse = (id: string): void => { setOpen((s) => { const next = new Set(s); next.delete(id); return next }) }

  const onKeyDown = (e: KeyboardEvent, id: string): void => {
    const at = rows.findIndex((r) => r.id === id)
    const { level } = rows[at]!
    const isFolder = tree!.entry(id).kind === 'folder'
    const keys: Record<string, () => void> = {
      ArrowDown: () => { move(rows[at + 1]?.id) },
      ArrowUp: () => { move(rows[at - 1]?.id) },
      Home: () => { move(rows[0]?.id) },
      End: () => { move(rows.at(-1)?.id) },
      ArrowRight: () => { if (isFolder && !open.has(id)) expand(id); else if (isFolder && rows[at + 1]?.level === level + 1) move(rows[at + 1]!.id) },
      ArrowLeft: () => { if (open.has(id)) collapse(id); else move(rows.slice(0, at).findLast((r) => r.level < level)?.id) },
      ' ': () => { onChange((t) => t && t.toggle(id)) }
    }
    const act = keys[e.key]
    if (!act || e.target !== e.currentTarget) return
    e.preventDefault()
    act()
  }

  if (!tree) return problem ? <ProblemNote problem={problem} /> : <p className="quiet">Opening the account…</p>
  return (
    <>
      <ProblemNote problem={problem} />
      <div className="tree-tools">
        <label className="inline">Sort by
          <select value={sort} onChange={(e) => { setSort(e.target.value as Sort) }}>
            <option value="name">Name</option><option value="size">Size</option><option value="newest">Newest</option>
          </select>
        </label>
        <button className="link" disabled={refreshing || loading.size > 0} onClick={() => void refresh()}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <div className="tree" role="tree" aria-label="Files and folders" aria-multiselectable="true" ref={list}>
        {rows.map(({ id, level, whole }) => {
          const entry = tree.entry(id)
          const tick = tree.tick(id)
          const isFolder = entry.kind === 'folder'
          const isOpen = open.has(id)
          const found = known(id)
          const size = isFolder ? found?.bytes ?? sizes.get(id) : entry.size
          return (
            <div key={id} data-id={id} role="treeitem" aria-label={entry.name} aria-level={level} aria-checked={ARIA[tick]}
              aria-expanded={isFolder ? isOpen : undefined} tabIndex={id === current ? 0 : -1} style={{ paddingLeft: (level - 1) * 22 + 8 }}
              onFocus={(e) => { if (e.target === e.currentTarget) setFocused(id) }} onKeyDown={(e) => { onKeyDown(e, id) }}>
              {isFolder
                ? <button className="twist" tabIndex={-1} aria-label={`${isOpen ? 'Close' : 'Open'} ${entry.name}`} disabled={refreshing || loading.has(id)}
                    onClick={() => { if (isOpen) collapse(id); else expand(id) }}><i className={isOpen ? 'arrow arrow-open' : 'arrow'} /></button>
                : <span className="twist" />}
              <input type="checkbox" tabIndex={-1} aria-label={`Choose ${entry.name}`} checked={tick === 'on'}
                ref={(box) => { if (box) box.indeterminate = tick === 'part' }} onChange={() => { onChange((t) => t && t.toggle(id)) }} />
              <span className={isFolder ? 'name name-folder' : 'name'}>{entry.name}</span>
              {entry.kind === 'unsupported' && <span className="note">Can't be copied</span>}
              {loading.has(id) && <span className="note">Opening…</span>}
              {scanned.get(id)?.unreadable && <span className="note">Couldn't be opened</span>}
              {found && isFolder && <span className="note file-count">{count(found.files, 'file')}</span>}
              {found && whole !== null && <Share part={found.bytes} whole={whole} />}
              {size != null && <span className="size">{bytes(size)}</span>}
            </div>
          )
        })}
      </div>
      {rows.length === 0 && <p className="quiet">This account has no files.</p>}
    </>
  )
}

/** What the latest scan says about the items in view. */
function useScanRows(api: Api, accountId: string, scan: number, open: ReadonlySet<string>): ReadonlyMap<string, ScanRow> {
  const [rows, setRows] = useState<{ scan: number; byId: ReadonlyMap<string, ScanRow> }>({ scan: 0, byId: new Map() })
  const asked = useRef({ scan: 0, folders: new Set<string>() })
  useEffect(() => {
    if (asked.current.scan !== scan) asked.current = { scan, folders: new Set() }
    if (scan === 0) return
    for (const folder of ['', ...open]) {
      if (asked.current.folders.has(folder)) continue
      asked.current.folders.add(folder)
      void api.scan.inside(accountId, folder).then((found) => {
        if (asked.current.scan !== scan) return
        setRows((r) => ({ scan, byId: new Map([...(r.scan === scan ? r.byId : []), ...found.map((row) => [row.id, row] as const)]) }))
      }).catch(() => {}) // the tree still works without sizes
    }
  }, [scan, open])
  return rows.scan === scan ? rows.byId : new Map()
}

/** Folder sizes take a while, so they are fetched a few at a time and fill in as they arrive. */
function useFolderSizes(api: Api, accountId: string) {
  const [sizes, setSizes] = useState<ReadonlyMap<string, number>>(new Map())
  const work = useRef<{ queue: (() => Promise<void>)[]; running: number; stopped: boolean }>({ queue: [], running: 0, stopped: false })
  useEffect(() => {
    const mine: typeof work.current = { queue: [], running: 0, stopped: false }
    work.current = mine
    return () => { mine.stopped = true; mine.queue = [] }
  }, [accountId])

  const measure = (id: string, folder: Parameters<Api['browse']['size']>[1]): void => {
    const mine = work.current
    const next = (): void => {
      while (!mine.stopped && mine.running < SIZES_AT_ONCE && mine.queue.length > 0) {
        mine.running++
        void mine.queue.shift()!().finally(() => { mine.running--; next() })
      }
    }
    mine.queue.push(async () => {
      const size = await api.browse.size(accountId, folder).catch(() => null)
      if (size !== null && !mine.stopped) setSizes((s) => new Map(s).set(id, size))
    })
    next()
  }
  /** Drops the folders still waiting. Sizes already shown stay until new ones arrive. */
  const forget = (): void => { work.current.queue = [] }
  return { sizes, measure, forget }
}
