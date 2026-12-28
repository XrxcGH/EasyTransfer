import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeEach, expect, test } from 'vitest'
import { buildPlan, defaultDestination } from '../../../src/main/planner/plan'
import type { Scanned } from '../../../src/main/planner/scan'
import { openStore, type Store } from '../../../src/main/store'
import type { Format, GoogleFormats, PlannedItem, SourceEntry } from '../../../src/shared/types'
import { tempDir } from '../../helpers/engine'
import { entry } from '../../helpers/items'
import { treeProvider } from '../../helpers/tree'

let dest: string
let store: Store
beforeEach(() => { dest = tempDir(); store = openStore(join(tempDir(), 'data.sqlite')) })

const folder = (name: string, key = name): SourceEntry => entry({ name, key, kind: 'folder', size: null })
const doc = (name: string, over: Partial<SourceEntry> = {}): SourceEntry => entry({ name, kind: 'googleDoc', size: null, ...over })
const at = (e: SourceEntry, ...parents: SourceEntry[]): Scanned => ({ entry: e, parents })

async function plan(found: Scanned[], over: { formats?: GoogleFormats; hash?: string } = {}) {
  async function* scanned(): AsyncIterable<Scanned> { yield* found }
  return buildPlan({
    scanned: scanned(), provider: treeProvider({}), destRoot: dest, formats: over.formats ?? { office: true, pdf: true },
    platform: 'win32', records: store.records, hashLocal: () => Promise.resolve(over.hash ?? 'none')
  })
}
const saved = (items: PlannedItem[], name: string) => items.filter((i) => i.entry.name === name).flatMap((i) => i.outputs.map((o) => [o.relPath, o.state]))

/** Does what a finished copy does: writes the files and saves the record. */
function finish(items: PlannedItem[]): void {
  for (const i of items.filter((x) => x.state === 'pending')) {
    const outputs = i.outputs.filter((o) => o.state === 'pending').map((o) => {
      const file = join(dest, o.relPath)
      if (i.entry.kind === 'folder') mkdirSync(file, { recursive: true })
      else { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, '0123456789') }
      const { size, mtimeMs } = statSync(file)
      return { format: o.format as Format, relPath: o.relPath, size, mtimeMs }
    })
    store.records.save(dest, {
      service: 'drive', itemKey: i.entry.key, sourcePath: i.sourcePath, modified: i.entry.modified, hashes: i.entry.hashes, outputs
    })
  }
}
const later = '2026-06-01T00:00:00.000Z'

test('plans new files and folders', async () => {
  const top = folder('Top')
  const { items, summary } = await plan([at(top), at(entry({ name: 'a.txt' }), top), at(doc('Plan'), top)])
  expect(saved(items, 'Top')).toEqual([['Top', 'pending']])
  expect(saved(items, 'a.txt')).toEqual([['Top/a.txt', 'pending']])
  expect(saved(items, 'Plan')).toEqual([['Top/Plan.docx', 'pending'], ['Top/Plan.pdf', 'pending']])
  expect(items.findIndex((i) => i.entry.name === 'Top')).toBe(0)
  expect(summary).toMatchObject({ files: 2, folders: 1, knownBytes: 10, unknownSizes: 1, toCopy: 3, converted: 1, unrecordedFilesPresent: false })
  expect(summary.freeBytes).toBeGreaterThan(0)
})

test('skips an unchanged file that is still there', async () => {
  finish((await plan([at(entry())])).items)
  const { items, summary } = await plan([at(entry())])
  expect(items[0]).toMatchObject({ state: 'skipped', notes: ['Already copied'] })
  expect(summary).toMatchObject({ unchanged: 1, toCopy: 0, knownBytes: 0 })
})

test('saves an edited file as a numbered copy', async () => {
  finish((await plan([at(entry({ name: 'Plan.docx' }))])).items)
  const { items } = await plan([at(entry({ name: 'Plan.docx', modified: later }))])
  expect(saved(items, 'Plan.docx')).toEqual([['Plan (2).docx', 'pending']])
})

test('notices an edit that kept the same date', async () => {
  finish((await plan([at(entry({ hashes: { md5: 'one' } }))])).items)
  expect(saved((await plan([at(entry({ hashes: { md5: 'two' } }))])).items, 'plan.txt')).toEqual([['plan (2).txt', 'pending']])
})

test('an edited Google file gets a new pair with one number', async () => {
  finish((await plan([at(doc('Plan'))])).items)
  expect(saved((await plan([at(doc('Plan', { modified: later }))])).items, 'Plan')).toEqual([['Plan (2).docx', 'pending'], ['Plan (2).pdf', 'pending']])
})

test('adds only the PDF when it is turned on later', async () => {
  finish((await plan([at(doc('Plan'))], { formats: { office: true, pdf: false } })).items)
  const { items } = await plan([at(doc('Plan'))])
  expect(saved(items, 'Plan')).toEqual([['Plan.docx', 'skipped'], ['Plan.pdf', 'pending']])
  expect(items[0]?.state).toBe('pending')
})

test('copies a missing file again under its old name', async () => {
  finish((await plan([at(entry())])).items)
  rmSync(join(dest, 'plan.txt'))
  expect(saved((await plan([at(entry())])).items, 'plan.txt')).toEqual([['plan.txt', 'pending']])
})

test('leaves an earlier copy alone if someone changed it', async () => {
  finish((await plan([at(entry())])).items)
  writeFileSync(join(dest, 'plan.txt'), 'my own notes')
  expect(saved((await plan([at(entry())])).items, 'plan.txt')).toEqual([['plan (2).txt', 'pending']])
  expect(readFileSync(join(dest, 'plan.txt'), 'utf8')).toBe('my own notes')
})

test('does not mistake a year in brackets for a copy number', async () => {
  const report = entry({ name: 'Report (2023).txt' })
  finish((await plan([at(report)])).items)
  writeFileSync(join(dest, 'Report (2023).txt'), 'my own notes')
  expect(saved((await plan([at(report)])).items, report.name)).toEqual([['Report (2023) (2).txt', 'pending']])
})

test('an item deleted at the source stays in the backup', async () => {
  finish((await plan([at(entry())])).items)
  expect((await plan([])).items).toEqual([])
  expect(readdirSync(dest)).toEqual(['plan.txt'])
})

test('copies a renamed or moved file to its new place', async () => {
  finish((await plan([at(entry({ key: 'k', name: 'old.txt' }))])).items)
  expect(saved((await plan([at(entry({ key: 'k', name: 'new.txt' }))])).items, 'new.txt')).toEqual([['new.txt', 'pending']])
  const top = folder('Top')
  expect(saved((await plan([at(top), at(entry({ key: 'k', name: 'old.txt' }), top)])).items, 'old.txt')).toEqual([['Top/old.txt', 'pending']])
})

test('recognizes a matching file it did not copy', async () => {
  writeFileSync(join(dest, 'plan.txt'), '0123456789')
  const { items, summary } = await plan([at(entry({ hashes: { md5: 'same' } }))], { hash: 'same' })
  expect(items[0]?.state).toBe('skipped')
  expect(summary.unrecordedFilesPresent).toBe(true)
  expect(store.records.find(dest, 'drive', 'key-plan.txt')).toHaveLength(1)
})

test('never replaces a different file it did not copy', async () => {
  writeFileSync(join(dest, 'PLAN.txt'), '9876543210')
  expect(saved((await plan([at(entry({ hashes: { md5: 'mine' } }))], { hash: 'other' })).items, 'plan.txt')).toEqual([['plan (2).txt', 'pending']])
})

test('keeps same-named folders and files apart, with the same names every time', async () => {
  const [a, b] = [folder('Photos', 'A'), folder('Photos', 'B')]
  const tree = [at(b), at(a), at(entry({ name: 'x.txt', key: '1' }), a), at(entry({ name: 'x.txt', key: '2' }), b),
    at(entry({ name: 'Twin.txt', key: 't2' })), at(entry({ name: 'Twin.txt', key: 't1' }))]
  const first = (await plan(tree)).items
  expect(saved(first, 'x.txt').map(([p]) => p).sort()).toEqual(['Photos (2)/x.txt', 'Photos/x.txt'])
  expect(saved(first, 'Twin.txt').map(([p]) => p).sort()).toEqual(['Twin (2).txt', 'Twin.txt'])
  finish(first)
  const earlier = folder('Photos', '0-sorts-first')
  const second = (await plan([at(earlier), ...tree])).items
  expect(second.filter((i) => i.state === 'pending').map((i) => i.outputs[0]?.relPath)).toEqual(['Photos (3)'])
  expect(second.filter((i) => i.state === 'skipped')).toHaveLength(6)
})

test('adds to a folder that is already there', async () => {
  mkdirSync(join(dest, 'top'))
  const top = folder('Top')
  const { items } = await plan([at(top), at(entry({ name: 'a.txt' }), top)])
  expect(saved(items, 'Top')).toEqual([['top', 'skipped']])
  expect(saved(items, 'a.txt')).toEqual([['top/a.txt', 'pending']])
})

test('makes room when a file has the name a folder needs', async () => {
  writeFileSync(join(dest, 'Top'), 'a file')
  expect(saved((await plan([at(folder('Top'))])).items, 'Top')).toEqual([['Top (2)', 'pending']])
})

test('a converted file and an ordinary file do not collide', async () => {
  const { items } = await plan([at(entry({ name: 'Plan.docx' })), at(doc('Plan'))])
  const all = items.flatMap((i) => i.outputs.map((o) => o.relPath))
  expect(new Set(all).size).toBe(3)
  expect(all).toContain('Plan (2).docx')
  expect(all).toContain('Plan (2).pdf')
})

test('creates the folders above a single selected file', async () => {
  const { items } = await plan([at(entry({ name: 'a.txt' }), folder('My Drive'), folder('Deep'))])
  expect(items.map((i) => i.outputs[0]?.relPath)).toEqual(['My Drive', 'My Drive/Deep', 'My Drive/Deep/a.txt'])
  expect(items[2]?.sourcePath).toBe('My Drive/Deep/a.txt')
})

test('lists what cannot be copied', async () => {
  const bad = folder('Locked')
  const { items, summary } = await plan([at(entry({ name: 'Survey', kind: 'unsupported' })), at(bad), { ...at(bad), error: "This folder couldn't be opened." }])
  expect(items.find((i) => i.entry.name === 'Survey')).toMatchObject({ state: 'unsupported', outputs: [] })
  expect(items.filter((i) => i.state === 'failed').map((i) => i.notes)).toEqual([["This folder couldn't be opened."]])
  expect(summary).toMatchObject({ unsupported: 1, unreadable: 1 })
})

test('notes changed names', async () => {
  const { items, summary } = await plan([at(entry({ name: 'a:b.txt' }))])
  expect(items[0]).toMatchObject({ outputs: [{ relPath: 'a：b.txt' }], notes: ['Saved as "a：b.txt"'] })
  expect(summary.renamed).toBe(1)
})

test('an edit made during a copy is caught next time', async () => {
  // The record keeps the date seen in the scan, even though newer content may have been fetched.
  finish((await plan([at(entry())])).items)
  expect((await plan([at(entry({ modified: '2026-01-02T03:10:00.000Z' }))])).items[0]?.state).toBe('pending')
})

test('suggests a dated folder that is not in use', () => {
  const day = new Date(2026, 11, 27)
  expect(defaultDestination(dest, 'Team files: Drive', day, process.platform === 'win32' ? 'win32' : 'darwin')).toBe(join(dest, 'Team files： Drive 2026-12-27'))
  mkdirSync(join(dest, 'Team files： Drive 2026-12-27'))
  expect(defaultDestination(dest, 'Team files: Drive', day, 'win32')).toBe(join(dest, 'Team files： Drive 2026-12-27 (2)'))
})
