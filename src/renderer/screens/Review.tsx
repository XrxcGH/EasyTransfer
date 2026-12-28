import { useState } from 'react'
import type { Api, PlanResult } from '../../shared/ipc'
import { ItemList } from '../components/ItemList'
import { ProblemNote } from '../components/ProblemNote'
import { bytes, count } from '../format'
import { useTask } from '../use-task'

export function Review({ api, plan, onStart, onBack }: { api: Api; plan: PlanResult; onStart(id: string): void; onBack(): void }) {
  const [everything, setEverything] = useState(false)
  const { busy, problem, run } = useTask()
  const s = plan.summary
  const facts = [
    s.unchanged > 0 && `${count(s.unchanged, 'item')} already copied, and will be skipped`,
    s.leftOut > 0 && `${count(s.leftOut, 'file')} left out by your filter`,
    s.converted > 0 && `${count(s.converted, 'online document')} will be converted`,
    s.renamed > 0 && `${count(s.renamed, 'item')} will get a different name, because the original can't be used on this computer or is already taken`,
    s.unsupported > 0 && `${count(s.unsupported, 'item')} can't be copied`,
    s.unreadable > 0 && `${count(s.unreadable, 'item')} couldn't be read`
  ].filter((f) => f !== false)

  return (
    <>
      <h1>Review the copy</h1>
      <section className="card">
        <h2 className="card-head">What will be copied</h2>
        <dl className="kv">
          <dt>Files</dt><dd>{count(s.files, 'file')} in {count(s.folders, 'folder')}</dd>
          <dt>Size</dt><dd>{bytes(s.knownBytes)}{s.unknownSizes > 0 && ` (estimate, as ${count(s.unknownSizes, 'file')} ${s.unknownSizes === 1 ? 'has' : 'have'} no size until converted)`}</dd>
          <dt>Save to</dt><dd className="path">{plan.destRoot}</dd>
          <dt>Free space</dt><dd>{bytes(s.freeBytes)}</dd>
        </dl>
      </section>

      {s.knownBytes > s.freeBytes && <div className="notice notice-stop"><p>Not enough free space. Free up {bytes(s.knownBytes - s.freeBytes)} more, or choose another folder.</p></div>}
      {s.unrecordedFilesPresent && <div className="notice notice-warn"><p>This folder already holds files that this app didn't copy. They stay as they are. Anything with the same name is saved as a numbered copy.</p></div>}
      {s.toCopy === 0 && <p>{s.unchanged > 0 ? 'Everything is already copied.' : 'There is nothing here that can be copied.'}</p>}
      {facts.length > 0 && <ul className="facts">{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
      <p className="quiet">Sharing settings, comments, and version history are not copied. Your online files are not changed.</p>
      <ProblemNote problem={problem} />
      <div className="buttons">
        <button className="primary" disabled={busy || s.toCopy === 0}
          onClick={() => void run(async () => { await api.transfers.start(plan.transferId); onStart(plan.transferId) })}>Start copying</button>
        <button disabled={busy} onClick={onBack}>Back</button>
        <button className="link" onClick={() => { setEverything(!everything) }}>{everything ? 'Hide the list' : 'See every item'}</button>
      </div>
      {s.unsupported > 0 && <ItemList api={api} id={plan.transferId} state="unsupported" title="Not copied" />}
      {s.unreadable > 0 && <ItemList api={api} id={plan.transferId} state="failed" title="Couldn't be read" />}
      {everything && <ItemList api={api} id={plan.transferId} state={null} title="Every item" />}
    </>
  )
}
