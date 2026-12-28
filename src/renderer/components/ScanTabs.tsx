import { useEffect, useRef, useState } from 'react'
import type { Api } from '../../shared/ipc'
import type { DuplicateGroup, DuplicatePage, FilePage, FileQuery, ScanFile, ScanRow, TypeRow } from '../../shared/types'
import { bytes, count, percent } from '../format'
import type { Tick } from '../tree'
import { squares } from '../treemap'
import { useLater } from '../use-later'
import { useTask } from '../use-task'
import { ProblemNote } from './ProblemNote'

/** What the tabs share. They open anew after each scan, so they only load once. */
interface Shared { api: Api; accountId: string }
interface Ticking { tickOf(id: string): Tick; onTick(id: string): void }

/** What is typed into the filters. Choose keeps it, so it is still there after a look at another tab. */
export interface Filters { name: string; type: string | null; smallest: string; largest: string; after: string; before: string; sort: FileQuery['sort'] }
export const NO_FILTERS: Filters = { name: '', type: null, smallest: '', largest: '', after: '', before: '', sort: 'size' }
const SORTS = { size: 'Largest', name: 'Name', newest: 'Newest' } as const

export function Share({ part, whole }: { part: number; whole: number }) {
  const share = whole > 0 ? part / whole : 0
  return <><span className="share" aria-hidden="true"><i style={{ transform: `scaleX(${share})` }} /></span><span className="size share-text">{percent(share)}</span></>
}

function FileRow({ file, tickOf, onTick }: Ticking & { file: ScanFile }) {
  const { entry, id, path } = file
  return (
    <li>
      <input type="checkbox" aria-label={`Choose ${path}`} checked={tickOf(id) === 'on'} onChange={() => { onTick(id) }} />
      <span className="name" title={path}>{path}</span>
      <span className="size">{new Date(entry.modified).toLocaleDateString()}</span>
      <span className="size">{entry.size === null ? 'No size' : bytes(entry.size)}</span>
    </li>
  )
}

const megabytes = (text: string): number | null => (text === '' || !(Number(text) >= 0) ? null : Math.round(Number(text) * 1e6))

export function FilesTab({ api, accountId, filters: form, onFilters: setForm, tickOf, onTick }: Shared & Ticking & { filters: Filters; onFilters(filters: Filters): void }) {
  const [types, setTypes] = useState<TypeRow[]>([])
  const [page, setPage] = useState<FilePage | null>(null)
  const { busy, problem, run } = useTask()
  const settled = useLater(form)
  const query: FileQuery = {
    name: settled.name.trim(), smallest: megabytes(settled.smallest), largest: megabytes(settled.largest),
    after: settled.after || null, before: settled.before || null, type: settled.type, sort: settled.sort
  }
  const key = JSON.stringify(query)
  const latest = useRef(key)
  latest.current = key
  const load = (from: ScanFile[]) => run(async () => {
    const next = await api.scan.files(accountId, query, from.length)
    if (latest.current === key) setPage({ ...next, rows: [...from, ...next.rows] })
  })
  useEffect(() => { void load([]) }, [key])
  useEffect(() => { void api.scan.types(accountId).then(setTypes, () => {}) }, [])

  const field = (label: string, name: 'name' | 'smallest' | 'largest' | 'after' | 'before', kind: string) =>
    <label className="field">{label}<input type={kind} min={kind === 'number' ? 0 : undefined} step={kind === 'number' ? 'any' : undefined} value={form[name]}
      placeholder={name === 'name' ? 'report or *.pdf' : undefined} onChange={(e) => { setForm({ ...form, [name]: e.target.value }) }} /></label>
  return (
    <>
      <div className="filters">
        {field('Name', 'name', 'text')}
        <label className="field">Type
          <select value={form.type ?? ''} onChange={(e) => { setForm({ ...form, type: e.target.value || null }) }}>
            <option value="">Any</option>
            {form.type && !types.some((t) => t.type === form.type) && <option>{form.type}</option>}
            {types.map((t) => <option key={t.type}>{t.type}</option>)}
          </select>
        </label>
        <label className="field">Sort by
          <select value={form.sort} onChange={(e) => { setForm({ ...form, sort: e.target.value as FileQuery['sort'] }) }}>
            {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {field('At least (MB)', 'smallest', 'number')}
        {field('At most (MB)', 'largest', 'number')}
        {field('Changed since', 'after', 'date')}
        {field('Changed before', 'before', 'date')}
      </div>
      <ProblemNote problem={problem} />
      {page && <p className="note" role="status">{page.total === 0 ? 'No files match.' : `${count(page.total, 'file')}, ${bytes(page.bytes)}`}</p>}
      <ul className="scan-list">{page?.rows.map((f) => <FileRow key={f.id} file={f} tickOf={tickOf} onTick={onTick} />)}</ul>
      {page && page.rows.length < page.total && <button disabled={busy} onClick={() => void load(page.rows)}>Show more</button>}
    </>
  )
}

export function TypesTab({ api, accountId, leftOut, onLeaveOut, onShow }: Shared & { leftOut: string[]; onLeaveOut(type: string): void; onShow(type: string): void }) {
  const [types, setTypes] = useState<TypeRow[] | null>(null)
  const { problem, run } = useTask()
  useEffect(() => { void run(async () => { setTypes(await api.scan.types(accountId)) }) }, [])
  const total = types?.reduce((sum, t) => sum + t.bytes, 0) ?? 0
  return (
    <>
      <ProblemNote problem={problem} />
      {types?.length === 0 && <p>No files were found.</p>}
      <ul className="scan-list types">
        {types?.map((t) => (
          <li key={t.type}>
            <strong className="name">{t.type}</strong>
            <span className="note">{count(t.files, 'file')}</span>
            <Share part={t.bytes} whole={total} />
            <span className="size">{bytes(t.bytes)}</span>
            <button className="link" aria-label={`Show ${t.type} files`} onClick={() => { onShow(t.type) }}>Show files</button>
            <button className="link" aria-label={`${leftOut.includes(t.type) ? 'Include' : 'Leave out'} ${t.type}`} onClick={() => { onLeaveOut(t.type) }}>
              {leftOut.includes(t.type) ? 'Include' : 'Leave out'}
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

export function DuplicatesTab({ api, accountId, tickOf, onTick }: Shared & Ticking) {
  const [page, setPage] = useState<DuplicatePage | null>(null)
  const { busy, problem, run } = useTask()
  const more = (group: number) => run(async () => {
    const next = await api.scan.sameFiles(accountId, group, page!.groups[group]!.files.length)
    setPage((p) => p && { ...p, groups: p.groups.map((g, n) => (n === group ? { ...g, files: [...g.files, ...next] } : g)) })
  })
  const load = (from: DuplicateGroup[]) => run(async () => {
    const next = await api.scan.duplicates(accountId, from.length)
    setPage({ ...next, groups: [...from, ...next.groups] })
  })
  useEffect(() => { void load([]) }, [])
  return (
    <>
      <ProblemNote problem={problem} />
      {page?.total === 0 && <p>No duplicates were found.</p>}
      {page && page.total > 0 && <p>{count(page.total, 'group')} of files that look the same. Extra copies with matching contents take {bytes(page.spare)}. Untick the ones you don't need.</p>}
      {page?.groups.map((g, n) => (
        <section key={g.files[0]!.id}>
          <h2 className="group-head">{count(g.count, 'file')}, {bytes(g.size)} each {g.certain
            ? <span className="badge badge-go">Same contents</span>
            : <span className="badge badge-warn" title="This service gives no fingerprint, so only the name and size were compared.">Might match</span>}</h2>
          <ul className="scan-list">{g.files.map((f) => <FileRow key={f.id} file={f} tickOf={tickOf} onTick={onTick} />)}</ul>
          {g.files.length < g.count && <button disabled={busy} onClick={() => void more(n)}>Show more files</button>}
        </section>
      ))}
      {page && page.groups.length < page.total && <button disabled={busy} onClick={() => void load(page.groups)}>Show more groups</button>}
    </>
  )
}

const BLOCKS = 60
const [MAP_WIDTH, MAP_HEIGHT] = [160, 100]

export function MapTab({ api, accountId }: Shared) {
  const [path, setPath] = useState<{ id: string; name: string }[]>([{ id: '', name: 'Everything scanned' }])
  const [shown, setShown] = useState<{ id: string; rows: ScanRow[] } | null>(null)
  const { problem, run } = useTask()
  const at = path.at(-1)!.id
  const latest = useRef(at)
  latest.current = at
  useEffect(() => { void run(async () => { const rows = await api.scan.inside(accountId, at); if (latest.current === at) setShown({ id: at, rows }) }) }, [at])

  const rows = (shown?.id === at ? shown.rows : []).filter((r) => r.bytes > 0)
  const total = rows.reduce((sum, r) => sum + r.bytes, 0)
  const large = rows.length > BLOCKS ? rows.slice(0, BLOCKS - 1) : rows
  const rest = rows.slice(large.length)
  const items: { id: string; name: string; bytes: number; folder: boolean }[] = large.map((r) => ({ id: r.id, name: r.entry.name, bytes: r.bytes, folder: r.entry.kind === 'folder' }))
  if (rest.length > 0) items.push({ id: 'rest', name: count(rest.length, 'smaller item'), bytes: rest.reduce((sum, r) => sum + r.bytes, 0), folder: false })
  items.sort((a, b) => b.bytes - a.bytes)
  const blocks = items.length > 0 ? squares(items.map((i) => i.bytes), MAP_WIDTH, MAP_HEIGHT) : []

  return (
    <>
      <nav className="crumbs" aria-label="Folder path">
        {path.map((p, n) => n === path.length - 1
          ? <span key={p.id} aria-current="page">{p.name}</span>
          : <button key={p.id} className="link" onClick={() => { setPath(path.slice(0, n + 1)) }}>{p.name}</button>)}
      </nav>
      <ProblemNote problem={problem} />
      {shown?.id === at && items.length === 0 && <p>Nothing here has a size.</p>}
      {items.length > 0 && (
        <div className="map">
          {items.map((item, n) => {
            const b = blocks[n]!
            const about = `${item.name}, ${bytes(item.bytes)}, ${percent(item.bytes / total)}`
            const place = { left: `${b.x / MAP_WIDTH * 100}%`, top: `${b.y / MAP_HEIGHT * 100}%`, width: `${b.width / MAP_WIDTH * 100}%`, height: `${b.height / MAP_HEIGHT * 100}%` }
            const text = b.width > 14 && b.height > 9 && <><b>{item.name}</b><span>{bytes(item.bytes)}</span></>
            return item.folder
              ? <button key={item.id} className="block block-folder" style={place} title={about} aria-label={`Open ${about}`} onClick={() => { setPath([...path, item]) }}>{text}</button>
              : <div key={item.id} className="block" style={place} title={about} role="img" aria-label={about}>{text}</div>
          })}
        </div>
      )}
      <p className="note">Files with no size, such as Google files, aren't on the map.</p>
    </>
  )
}
