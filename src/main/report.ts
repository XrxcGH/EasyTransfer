import { open } from 'node:fs/promises'
import { typeOf } from '../shared/filters'
import type { CheckResult, ItemState, PlannedItem, PlannedOutput, ReportSummary } from '../shared/types'
import type { Store } from './store'
import type { Survey } from './survey'

const PAGE = 1000

export const summary = (store: Store, id: string): ReportSummary => ({ counts: store.transfers.counts(id), ...store.transfers.totals(id) })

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
  const result = state === 'skipped' && !output ? 'Left out' : RESULTS[state]
  return [item.sourcePath, written ? output.relPath : '', result, output?.check ? CHECKS[output.check] : '', reason, item.entry.webUrl ?? '']
    .map(cell).join(',')
}

async function writeCsv(file: string, header: string, rows: Iterable<string>): Promise<void> {
  const handle = await open(file, 'w')
  try {
    let page = [`\ufeff${header}`] // the mark makes Excel read accents correctly
    for (const row of rows) {
      page.push(row)
      if (page.length >= PAGE) { await handle.write(page.join('\r\n') + '\r\n'); page = [] }
    }
    if (page.length > 0) await handle.write(page.join('\r\n') + '\r\n')
  } finally {
    await handle.close()
  }
}

export function exportCsv(store: Store, id: string, file: string): Promise<void> {
  function* rows(): Iterable<string> {
    for (const item of store.transfers.every(id)) {
      if (item.outputs.length === 0) yield row(item); else for (const output of item.outputs) yield row(item, output)
    }
  }
  return writeCsv(file, 'Source path,Saved as,Result,Check,Reason,Link', rows())
}

export function exportScan(survey: Survey, file: string): Promise<void> {
  function* rows(): Iterable<string> {
    for (const { path, entry } of survey.everyFile()) {
      yield [path, typeOf(entry), entry.size === null ? '' : String(entry.size), entry.modified, entry.webUrl ?? ''].map(cell).join(',')
    }
  }
  return writeCsv(file, 'Path,Type,Size in bytes,Modified,Link', rows())
}
