import { useCallback, useEffect, useRef, useState } from 'react'
import type { Api, HistoryRow } from '../../shared/ipc'
import { PAUSED } from '../../shared/messages'
import type { Progress, ReportSummary } from '../../shared/types'
import { ItemList } from '../components/ItemList'
import { ProblemNote } from '../components/ProblemNote'
import { CopyAgainNotice, SigningIn, type CopyAgain } from '../components/Waiting'
import { amounts, bytes, count, duration, type Sizes } from '../format'
import { useTask } from '../use-task'

interface Props { api: Api; id: string; again: CopyAgain }

/** One transfer, from its first file to its report. */
export function Transfer({ api, id, again }: Props) {
  const [row, setRow] = useState<HistoryRow | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [saved, setSaved] = useState<Sizes | null>(null)
  /** Goes up whenever the copy stops. A quick retry goes from finished to finished, and still needs a new report. */
  const [stops, setStops] = useState(0)
  const { problem, run } = useTask()
  const refresh = useCallback(() => run(async () => {
    const latest = await api.transfers.current()
    if (latest?.transferId === id) setProgress(latest); else setSaved(await api.transfers.sizes(id))
    setRow((await api.transfers.history()).find((r) => r.id === id) ?? null)
  }), [api, id, run])

  useEffect(() => {
    void refresh()
    return api.transfers.onProgress((p) => {
      if (p.transferId !== id) return
      setProgress(p)
      if (p.state === 'running') return
      setStops((n) => n + 1)
      void refresh()
    })
  }, [api, id, refresh])

  if (!row) return <ProblemNote problem={problem} />
  const now = progress ? { ...row, state: progress.state, pauseReason: progress.pauseReason, counts: progress.counts } : row
  return now.state === 'running' || now.state === 'paused' || now.state === 'planned'
    ? <Copying api={api} row={now} progress={progress} sizes={progress ?? saved} refresh={refresh} />
    : <Report key={stops} api={api} row={now} again={again} refresh={refresh} />
}

function Copying({ api, row, progress, sizes, refresh }: { api: Api; row: HistoryRow; progress: Progress | null; sizes: Sizes | null; refresh(): Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const question = useRef<HTMLDivElement>(null)
  useEffect(() => { if (asking) question.current?.scrollIntoView({ block: 'nearest' }) }, [asking]) // it opens below the edge of a small window
  const waiting = useRef(false)
  // Once this screen closes, nothing else could finish or cancel its sign-in.
  useEffect(() => () => { if (waiting.current) void api.accounts.cancelConnect() }, [])
  const { busy, problem, run } = useTask()
  const act = (work: () => Promise<unknown>) => void run(async () => { await work(); await refresh() })
  const paused = row.state === 'paused'
  const total = Object.values(row.counts).reduce((a, b) => a + b, 0)
  const done = total - row.counts.pending - row.counts.copying
  // Small files hardly move the size, and Google files have none, so fall back to counting.
  const share = sizes && sizes.bytesKnown > 0 ? sizes.bytesDone / sizes.bytesKnown : total > 0 ? done / total : 0
  const percent = Math.min(done === total ? 100 : 99, Math.floor(share * 100))
  const [here, left] = amounts(sizes, done, total)
  const reason = row.pauseReason ?? 'user'
  // Files without a size take time too, but nobody can say how much.
  const seconds = progress && progress.bytesPerSecond > 0 && progress.bytesKnown > progress.bytesDone ? (progress.bytesKnown - progress.bytesDone) / progress.bytesPerSecond : null
  const resume = (): Promise<unknown> => api.transfers.resume(row.id)
  const signIn = async (): Promise<void> => {
    waiting.current = true
    setSigningIn(true)
    try { await api.accounts.reconnect(row.accountId) } finally { waiting.current = false; setSigningIn(false) }
    await resume()
  }

  return (
    <>
      <h1>{paused ? 'Copy paused' : 'Copying'}</h1>
      <section className="card">
        <h2 className="card-head">{row.accountLabel}</h2>
        <div className="card-body">
          <p className="num-big">{percent}%</p>
          <div className="bar" role="progressbar" aria-label="Copy progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <div className={paused ? 'bar-fill bar-paused' : 'bar-fill'} style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }} />
          </div>
          <p className="amounts"><span>{here}</span><span>{left}</span></p>
          <p>
            {done.toLocaleString()} of {count(total, 'item')} done
            {!paused && seconds !== null && `. Finishes in ${duration(seconds)} at ${bytes(progress!.bytesPerSecond)} a second.`}
          </p>
          <p className="path note">Saving to {row.destRoot}</p>
        </div>
      </section>
      <Announce text={`${percent}% copied, ${done} of ${total} items`} />
      {row.counts.failed > 0 && <p>{count(row.counts.failed, 'item')} couldn't be copied. The report explains why.</p>}
      <ProblemNote problem={problem} />

      {paused
        ? <div className={reason === 'user' ? 'notice notice-info' : 'notice notice-warn'} role="status"><p>{PAUSED[reason]}</p></div>
        : <ul className="current">{progress?.current.map((path, n) => <li key={n} className="path">{path}</li>)}</ul>}

      {signingIn && <SigningIn api={api} />}
      {asking
        ? <div className="notice notice-warn" ref={question}>
            <p>Stop this copy? Files that are already finished stay on your computer.</p>
            <div className="buttons">
              <button className="danger" onClick={() => { act(() => api.transfers.cancel(row.id)) }}>Stop and keep finished files</button>
              <button onClick={() => { setAsking(false) }}>Keep copying</button>
            </div>
          </div>
        : <div className="buttons">
            {!paused && <button disabled={busy} onClick={() => { act(() => api.transfers.pause()) }}>Pause</button>}
            {paused && reason === 'signIn' && !signingIn &&
              <button className="primary" disabled={busy} onClick={() => { act(signIn) }}>Sign in again</button>}
            {paused && reason !== 'signIn' &&
              <button className="primary" disabled={busy} onClick={() => { act(resume) }}>{reason === 'offline' ? 'Try now' : 'Resume'}</button>}
            <button onClick={() => { setAsking(true) }}>Cancel copy</button>
          </div>}
    </>
  )
}

/** Tells screen readers how it's going, at most every 10 seconds. */
function Announce({ text }: { text: string }) {
  const latest = useRef(text)
  latest.current = text
  const [said, setSaid] = useState(text)
  useEffect(() => {
    const timer = setInterval(() => { setSaid(latest.current) }, 10_000)
    return () => { clearInterval(timer) }
  }, [])
  return <p className="unseen" aria-live="polite">{said}</p>
}

function Report({ api, row, again, refresh }: { api: Api; row: HistoryRow; again: CopyAgain; refresh(): Promise<void> }) {
  const [report, setReport] = useState<ReportSummary | null>(null)
  const [saved, setSaved] = useState(false)
  const { busy, problem, run } = useTask()
  useEffect(() => { void run(async () => { setReport(await api.transfers.report(row.id)) }) }, [])
  if (!report) return <ProblemNote problem={problem} />

  const { counts: c, checks } = report
  const toCheck = c.failed + c.unsupported
  const facts = [
    c.skipped > report.leftOut && `${count(c.skipped - report.leftOut, 'item')} already copied before`,
    report.leftOut > 0 && `${count(report.leftOut, 'file')} left out by your filter`,
    report.converted > 0 && `${count(report.converted, 'online document')} converted`,
    report.renamed > 0 && `${count(report.renamed, 'item')} saved with a different name`,
    c.pending > 0 && `${count(c.pending, 'item')} not copied`,
    checks.verified > 0 && `${count(checks.verified, 'file')} checked against the original's contents`,
    checks.sizeMatched > 0 && `${count(checks.sizeMatched, 'file')} checked by size only, because the service gives no fingerprint`,
    checks.exported > 0 && `${count(checks.exported, 'converted file')} checked to make sure ${checks.exported === 1 ? 'it opens' : 'they open'}`
  ].filter((f) => f !== false)

  return (
    <>
      <h1>{row.state === 'canceled' ? 'Stopped early' : toCheck > 0 ? `Finished with ${count(toCheck, 'item')} to check` : 'Finished'}</h1>
      <section className="card">
        <h2 className="card-head">{row.accountLabel}</h2>
        <dl className="kv">
          <dt>Copied</dt><dd>{count(c.copied, 'item')}, {bytes(report.bytes)}</dd>
          <dt>Saved to</dt><dd className="path">{row.destRoot}</dd>
        </dl>
      </section>
      {facts.length > 0 && <ul className="facts">{facts.map((f) => <li key={f}>{f}</li>)}</ul>}
      <ProblemNote problem={problem} />
      <div className="buttons">
        <button className="primary" onClick={() => void run(() => api.transfers.openFolder(row.id))}>Open folder</button>
        {c.failed > 0 && <button disabled={busy} onClick={() => void run(async () => { await api.transfers.retryFailed(row.id); await refresh() })}>Retry failed</button>}
        <button disabled={busy} onClick={() => void run(async () => { setSaved(await api.transfers.exportCsv(row.id)) })}>Export CSV</button>
        <button disabled={again.busy} onClick={() => { again.start(row.id) }}>Copy again</button>
      </div>
      {again.id === row.id && <CopyAgainNotice api={api} again={again} />}
      {saved && <p role="status">Report saved.</p>}
      {c.failed > 0 && <ItemList api={api} id={row.id} state="failed" title="Couldn't be copied" />}
      {c.unsupported > 0 && <ItemList api={api} id={row.id} state="unsupported" title="Can't be saved outside the service" />}
    </>
  )
}
