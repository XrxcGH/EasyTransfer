import { useEffect, useState } from 'react'
import type { Api, HistoryRow } from '../../shared/ipc'
import { ProblemNote } from '../components/ProblemNote'
import { CopyAgainNotice, type CopyAgain } from '../components/Waiting'
import { count, day } from '../format'
import { useTask } from '../use-task'

/** Each state has a glyph and a word, so color is never the only cue. */
const STATES = {
  planned: ['', 'Not started', ''], running: ['●', 'Copying', 'badge-info'], paused: ['!', 'Paused', 'badge-warn'],
  canceled: ['✕', 'Stopped early', ''], finished: ['✓', 'Finished', 'badge-go']
} as const

export function History({ api, again, onOpen }: { api: Api; again: CopyAgain; onOpen(id: string): void }) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null)
  const { problem, run } = useTask()
  useEffect(() => { void run(async () => { setRows(await api.transfers.history()) }) }, [])

  return (
    <>
      <h1>Past copies</h1>
      <ProblemNote problem={problem} />
      <CopyAgainNotice api={api} again={again} />
      {rows?.length === 0 && <p>Copies you start appear here, so you can check the report or copy only what changed.</p>}
      <ul className="rows">
        {rows?.map((r) => {
          const [glyph, word, tone] = STATES[r.state]
          const toCheck = r.counts.failed + r.counts.unsupported
          return (
            <li key={r.id}>
              <div className="row-main">
                <strong>{r.accountLabel}, {day(r.createdAt)}</strong>
                <span className="path">{r.destRoot}</span>
                <span className="note"><span className={`badge ${tone}`}>{glyph} {word}</span> {count(r.counts.copied, 'item')} copied{toCheck > 0 && `, ${toCheck.toLocaleString()} to check`}.</span>
              </div>
              <button onClick={() => { onOpen(r.id) }}>{r.state === 'finished' || r.state === 'canceled' ? 'Report' : 'Open'}</button>
              {(r.state === 'finished' || r.state === 'canceled') &&
                <button disabled={again.busy} onClick={() => { again.start(r.id) }}>Copy again</button>}
            </li>
          )
        })}
      </ul>
    </>
  )
}
