import { expect, test } from 'vitest'
import type { Scanned } from '../../src/main/planner/scan'
import { buildSurvey } from '../../src/main/survey'
import type { SourceEntry } from '../../src/shared/types'
import { entry } from '../helpers/items'
import { limit } from '../helpers/speed'

const folder = (name: string, key = name): SourceEntry => entry({ name, key, kind: 'folder', size: null })
const file = (name: string, size: number | null, over: Partial<SourceEntry> = {}): SourceEntry => entry({ name, key: name, size, ...over })
const top = folder('Top')
const sub = folder('Sub')
const survey = (...found: Scanned[]) => buildSurvey((async function* () { yield* found })())
const at = (parents: SourceEntry[], ...entries: SourceEntry[]): Scanned[] => entries.map((e) => ({ entry: e, parents }))
const all = { name: '', smallest: null, largest: null, after: null, before: null, type: null, sort: 'size' } as const

test('adds up sizes and files through every folder', async () => {
  const s = await survey(...at([], top), ...at([top], sub, file('a.txt', 5)), ...at([top, sub], file('b.txt', 7), file('c', null, { kind: 'googleDoc' })))
  expect(s.summary).toEqual({ files: 3, folders: 2, bytes: 12, unknownSizes: 1, unreadable: 0 })
  expect(s.inside('').map((r) => [r.id, r.bytes, r.files])).toEqual([['Top', 12, 3]])
  expect(s.inside('Top').map((r) => [r.id, r.bytes, r.files, r.unknownSizes])).toEqual([['Top\nSub', 7, 2, 1], ['Top\na.txt', 5, 1, 0]])
  expect(s.inside('Elsewhere')).toEqual([])
})

test('counts a folder that could not be opened once, and marks it', async () => {
  const s = await survey(...at([], top), ...at([top], sub), { entry: sub, parents: [top], error: "This folder couldn't be opened." })
  expect(s.summary).toMatchObject({ folders: 2, unreadable: 1 })
  expect(s.inside('Top')[0]).toMatchObject({ id: 'Top\nSub', unreadable: true })
})

test('adds folders above a scanned item that were not scanned themselves', async () => {
  const s = await survey(...at([top, sub], file('b.txt', 7)))
  expect(s.inside('Top')[0]).toMatchObject({ id: 'Top\nSub', bytes: 7, files: 1 })
})

test('lists the largest files first, a page at a time', async () => {
  const many = Array.from({ length: 450 }, (_, n) => file(`f${n}`, n))
  const s = await survey(...at([], top), ...at([top], ...many))
  const first = s.files(all, 0)
  expect(first.total).toBe(450)
  expect(first.rows).toHaveLength(200)
  expect(first.rows[0]).toMatchObject({ id: 'Top\nf449', path: 'Top/f449' })
  expect(s.files(all, 400).rows).toHaveLength(50)
})

test('filters by name, size, date, and type together', async () => {
  const s = await survey(...at([], top), ...at([top],
    file('Trip.JPG', 100, { modified: '2026-05-01T00:00:00Z' }), file('trip.png', 100), file('old.jpg', 100, { modified: '2020-05-01T00:00:00Z' }), file('tiny.jpg', 1)))
  const names = (query: object): string[] => s.files({ ...all, ...query }, 0).rows.map((r) => r.entry.name).sort()
  expect(names({ name: 'trip' })).toEqual(['Trip.JPG', 'trip.png'])
  expect(names({ name: '*.jpg' })).toEqual(['Trip.JPG', 'old.jpg', 'tiny.jpg'])
  expect(names({ type: '.jpg', smallest: 50, after: '2026-01-01' })).toEqual(['Trip.JPG'])
  expect(names({ largest: 50 })).toEqual(['tiny.jpg'])
  expect(names({ before: '2021-01-01' })).toEqual(['old.jpg'])
})

test('sums up file types, largest first', async () => {
  const s = await survey(...at([], top), ...at([top], file('a.PDF', 5), file('b.pdf', 6), file('README', 3),
    file('Plan', null, { kind: 'googleDoc', mimeType: 'application/vnd.google-apps.document' })))
  expect(s.types()).toEqual([
    { type: '.pdf', files: 2, bytes: 11 }, { type: 'No type', files: 1, bytes: 3 }, { type: 'Google Docs', files: 1, bytes: 0 }
  ])
})

test('groups files with the same contents, and only guesses without a checksum', async () => {
  const md5 = (value: string) => ({ hashes: { md5: value } })
  const s = await survey(...at([], top), ...at([top], sub, file('a', 10, md5('x')), file('b', 10, md5('x')), file('c', 10, md5('y')), file('n', 4), file('e1', 0, md5('z')), file('e2', 0, md5('z'))),
    ...at([top, sub], { ...file('n', 4), key: 'other' }))
  const { groups, total, spare } = s.duplicates(0)
  expect(groups.map((g) => [g.certain, g.files.map((f) => f.path)])).toEqual([[true, ['Top/a', 'Top/b']], [false, ['Top/n', 'Top/Sub/n']]])
  expect(total).toBe(2)
  expect(spare).toBe(10) // only certain groups count
})

test('totals the ticked items without the ones left out', async () => {
  const s = await survey(...at([], top), ...at([top], sub, file('a.txt', 5)), ...at([top, sub], file('b.tmp', 7), file('Doc', null, { kind: 'googleDoc' })))
  expect(s.total(['Top'], { patterns: [], types: [] })).toEqual({ files: 3, bytes: 12, unknownSizes: 1, missing: 0 })
  expect(s.total(['Top\nSub', 'New'], { patterns: ['*.TMP'], types: [] })).toEqual({ files: 1, bytes: 0, unknownSizes: 1, missing: 1 })
})

test('sorts by name as people expect', async () => {
  const s = await survey(...at([], top), ...at([top], ...['b', 'File 10', 'Éclair', 'file 2', 'A', 'zebra', 'eclipse'].map((n) => file(n, 1))))
  expect(s.files({ ...all, sort: 'name' }, 0).rows.map((r) => r.entry.name)).toEqual(['A', 'b', 'Éclair', 'eclipse', 'file 2', 'File 10', 'zebra'])
})

test('counts every file in a large group of duplicates, and gives the rest a page at a time', async () => {
  const s = await survey(...at([], top), ...at([top], ...Array.from({ length: 500 }, (_, n) => file(`c${n}`, 10, { hashes: { md5: 'x' } }))))
  const { groups, spare } = s.duplicates(0)
  expect([groups[0]!.count, groups[0]!.files.length, spare]).toEqual([500, 200, 4990])
  expect(s.sameFiles(0, 200)).toHaveLength(200)
  expect(s.sameFiles(0, 400).map((f) => f.entry.name)).toHaveLength(100)
  expect(s.sameFiles(7, 0)).toEqual([])
})

test('stays quick with 200,000 files', async () => {
  async function* many(): AsyncIterable<Scanned> {
    yield { entry: top, parents: [] }
    for (let d = 0; d < 200; d++) {
      const dir = folder(`d${d}`)
      yield { entry: dir, parents: [top] }
      for (let n = 0; n < 1000; n++) yield { entry: file(`f${d}-${n}.jpg`, n, { hashes: { md5: `${n}` } }), parents: [top, dir] }
    }
  }
  let [longest, last] = [0, performance.now()]
  const watch = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now() }, 5)
  async function* spread(): AsyncIterable<Scanned> { // a real scan waits for the service after every folder
    for await (const found of many()) { if (found.entry.kind === 'folder') await new Promise((next) => { setTimeout(next, 0) }); yield found }
  }
  const s = await buildSurvey(spread())
  clearInterval(watch)
  expect(longest).toBeLessThan(limit(500)) // nothing else in the app has to wait
  const start = performance.now()
  for (const work of [() => s.files({ ...all, name: '9*9' }, 0), () => s.types(), () => s.files({ ...all, sort: 'name' }, 0), () => s.files({ ...all, sort: 'newest' }, 0), () => s.duplicates(0), () => s.total(['Top'], { patterns: ['*.tmp', '~$*'], types: ['.zip'] })]) {
    const from = performance.now()
    work()
    expect(performance.now() - from).toBeLessThan(limit(1000))
  }
  expect(performance.now() - start).toBeLessThan(limit(4000))
})

test('a folder that was only partly scanned says so, and its total is a minimum', async () => {
  const s = await survey(...at([top], sub), ...at([top, sub], file('b.txt', 7)))
  expect(s.inside('')[0]).toMatchObject({ id: 'Top', partial: true })
  expect(s.inside('Top')[0]).toMatchObject({ id: 'Top\nSub', partial: false })
  expect(s.total(['Top'], { patterns: [], types: [] })).toEqual({ files: 1, bytes: 7, unknownSizes: 0, missing: 1 })
  expect(s.total(['Top\nSub'], { patterns: [], types: [] })).toMatchObject({ missing: 0 })
})

test('a total with a folder that could not be opened is a minimum', async () => {
  const s = await survey(...at([], top), ...at([top], file('a.txt', 5)), { entry: sub, parents: [top], error: "This folder couldn't be opened." })
  expect(s.total(['Top'], { patterns: [], types: [] })).toEqual({ files: 1, bytes: 5, unknownSizes: 0, missing: 1 })
})
