import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { exportCsv, summary } from '../../src/main/report'
import { openStore } from '../../src/main/store'
import type { PlannedItem, PlannedOutput } from '../../src/shared/types'
import { tempDir } from '../helpers/engine'
import { entry, item, transfer } from '../helpers/items'

const out = (over: Partial<PlannedOutput>): PlannedOutput => ({ format: 'original', relPath: 'x', state: 'copied', check: 'verified', error: null, ...over })
function saved(items: PlannedItem[]) {
  const store = openStore(join(tempDir(), 'data.sqlite'))
  store.transfers.create(transfer(), items)
  return store
}
async function csv(items: PlannedItem[]): Promise<string> {
  const file = join(tempDir(), 'report.csv')
  await exportCsv(saved(items), 't1', file)
  return readFileSync(file, 'utf8')
}

test('adds up everything that was planned', () => {
  const store = saved([
    item('a', { state: 'copied', entry: entry({ name: 'a.txt', size: 5 }), outputs: [out({ relPath: 'a.txt' })] }),
    item('b', { state: 'copied', entry: entry({ name: 'Plan', kind: 'googleDoc', size: null }), outputs: [out({ format: 'docx', check: 'exported' }), out({ format: 'pdf', check: 'exported' })] }),
    item('c', { state: 'copied', entry: entry({ name: 'c:d', size: 7 }), outputs: [out({ check: 'sizeMatched' })], notes: ['Saved as "c：d"'] }),
    item('d', { state: 'skipped' }), item('e', { state: 'unsupported', outputs: [] }), item('f', { state: 'failed' })
  ])
  const s = summary(store, 't1')
  expect(s).toEqual({
    counts: { pending: 0, copying: 0, copied: 3, skipped: 1, unsupported: 1, failed: 1 },
    converted: 1, renamed: 1, bytes: 12, leftOut: 0, checks: { verified: 1, sizeMatched: 1, exported: 2 }
  })
  expect(Object.values(s.counts).reduce((x, y) => x + y)).toBe(6)
})

test('writes one row for each saved file, in plain words', async () => {
  const text = await csv([
    item('a', { state: 'failed', sourcePath: 'My Drive/Plan', entry: entry({ kind: 'googleDoc', webUrl: 'https://drive.google.com/open?id=1' }), notes: ['The PDF is missing.'],
      outputs: [out({ format: 'docx', relPath: 'My Drive/Plan.docx', check: 'exported' }), out({ format: 'pdf', relPath: 'My Drive/Plan.pdf', state: 'failed', check: null, error: 'It is too large.' })] }),
    item('b', { state: 'unsupported', sourcePath: 'Survey', outputs: [], notes: ["This type of file can't be saved outside its own service."] })
  ])
  expect(text.replace('\ufeff', '').split('\r\n')).toEqual([
    'Source path,Saved as,Result,Check,Reason,Link',
    'My Drive/Plan,My Drive/Plan.docx,Copied,Converted file opens,,https://drive.google.com/open?id=1',
    'My Drive/Plan,,Failed,,It is too large.,https://drive.google.com/open?id=1',
    "Survey,,Can't be copied,,This type of file can't be saved outside its own service.,",
    ''
  ])
})

test('keeps commas, quotes, line breaks, and accents intact', async () => {
  const text = await csv([item('a', { state: 'copied', sourcePath: 'Café, "new"\nplan.txt', outputs: [out({ relPath: 'Café.txt' })] })])
  expect(text.startsWith('\ufeff')).toBe(true)
  expect(text).toContain('"Café, ""new""\nplan.txt",Café.txt,Copied')
})

test('never lets a file name run as a spreadsheet formula', async () => {
  const text = await csv(['=1+1.txt', '@x.txt', '+a', '-b', '\t=c'].map((name, n) =>
    item(`i${n}`, { state: 'copied', sourcePath: name, outputs: [out({ relPath: name })] })))
  for (const row of text.replace('\ufeff', '').split('\r\n').slice(1, -1)) expect(row).toMatch(/^'.*,'/)
})

test('leaves out raw error text', async () => {
  const text = await csv([item('a', { state: 'failed', notes: ["It couldn't be copied."], details: ['token=ya29.secret'] })])
  expect(text).not.toContain('ya29')
})
