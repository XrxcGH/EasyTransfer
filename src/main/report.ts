import { open } from 'node:fs/promises'
import type { CheckResult, ItemState, PlannedItem, PlannedOutput, ReportSummary } from '../shared/types'
import type { Store } from './store'

const PAGE = 1000

function* everyItem(store: Store, id: string): Iterable<PlannedItem> {
  for (let offset = 0; ; offset += PAGE) {
    const page = store.transfers.items(id, { offset, limit: PAGE })
    yield* page
    if (page.length < PAGE) return
  }
}

export function summary(store: Store, id: string): ReportSummary {
  const checks: Record<CheckResult, number> = { verified: 0, sizeMatched: 0, exported: 0 }
  let [converted, renamed, bytes] = [0, 0, 0]
  for (const item of everyItem(store, id)) {
    if (item.state !== 'copied') continue
    if (item.outputs.some((o) => o.format !== 'original')) converted++
    if (item.notes.some((n) => n.startsWith('Saved as'))) renamed++
    bytes += item.entry.size ?? 0
    for (const output of item.outputs) if (output.check) checks[output.check]++
  }
  return { counts: store.transfers.counts(id), converted, renamed, bytes, checks }
}

const RESULTS: Record<ItemState, string> = {
  pending: 'Not copied yet', copying: 'Not copied yet', copied: 'Copied', skipped: 'Already copied', unsupported: "Can't be copied", failed: 'Failed'
}
const CHECKS: Record<CheckResult, string> = { verified: 'Contents match', sizeMatched: 'Size matches', exported: 'Converted file opens' }

function cell(value: string): string {
  // Excel would run a cell that starts with one of these as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

function row(item: PlannedItem, output?: PlannedOutput): string {
  const state = output?.state ?? item.state
  const written = output && (state === 'copied' || state === 'skipped')
  const reason = output ? output.error ?? '' : item.notes.join(' ')
  return [item.sourcePath, written ? output.relPath : '', RESULTS[state], output?.check ? CHECKS[output.check] : '', reason, item.entry.webUrl ?? '']
    .map(cell).join(',')
}

export async function exportCsv(store: Store, id: string, file: string): Promise<void> {
  const handle = await open(file, 'w')
  try {
    await handle.write('\ufeffSource path,Saved as,Result,Check,Reason,Link\r\n') // the mark makes Excel read accents correctly
    let rows: string[] = []
    for (const item of everyItem(store, id)) {
      if (item.outputs.length === 0) rows.push(row(item)); else rows.push(...item.outputs.map((o) => row(item, o)))
      if (rows.length >= PAGE) { await handle.write(rows.join('\r\n') + '\r\n'); rows = [] }
    }
    if (rows.length > 0) await handle.write(rows.join('\r\n') + '\r\n')
  } finally {
    await handle.close()
  }
}
