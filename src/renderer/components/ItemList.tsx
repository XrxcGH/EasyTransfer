import { useEffect, useState } from 'react'
import { PAGE_SIZE, type Api } from '../../shared/ipc'
import type { ItemState, PlannedItem } from '../../shared/types'
import { useTask } from '../use-task'
import { Details, ProblemNote } from './ProblemNote'

/** Items of a transfer, a page at a time. */
export function ItemList({ api, id, state, title }: { api: Api; id: string; state: ItemState | null; title: string }) {
  const [items, setItems] = useState<PlannedItem[]>([])
  const [more, setMore] = useState(false)
  const { busy, problem, run } = useTask()
  const load = (from: PlannedItem[]) => run(async () => {
    const page = await api.transfers.items(id, from.length, state)
    setItems([...from, ...page])
    setMore(page.length === PAGE_SIZE)
  })
  useEffect(() => { void load([]) }, [id, state])

  return (
    <section className="items">
      <h2>{title}</h2>
      <ProblemNote problem={problem} />
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span className="path">{item.sourcePath}</span>
            {item.notes.map((note, n) => <span className="note" key={n}>{note}</span>)}
            {item.outputs.filter((o) => o.error).map((o) => <span className="note" key={o.format}>{o.error}</span>)}
            <Details text={(item.details ?? []).join('\n')} />
            {item.entry.webUrl && (item.state === 'unsupported' || item.state === 'failed') &&
              <button className="link" onClick={() => void run(() => api.openLink(item.entry.webUrl!))}>Open online</button>}
          </li>
        ))}
      </ul>
      {more && <button disabled={busy} onClick={() => void load(items)}>Show more</button>}
    </section>
  )
}
