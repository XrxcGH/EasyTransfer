import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { Engine } from '../../../src/main/engine/process'
import type { Provider } from '../../../src/main/providers'
import { copyFile } from '../../../src/main/providers/types'
import type { CopyRecord } from '../../../src/main/store'
import { copyItem, type CopyContext } from '../../../src/main/transfer/copy-item'
import { place } from '../../../src/main/transfer/place'
import { CheckFailed, verify } from '../../../src/main/transfer/verify'
import type { Format, PlannedItem, SourceEntry } from '../../../src/shared/types'
import { REAL_COPY, tempDir, testEngine } from '../../helpers/engine'
import { docx, pdf, zip } from '../../helpers/files'
import { entry, item } from '../../helpers/items'
import { treeProvider } from '../../helpers/tree'

let engine: Engine
beforeAll(async () => { engine = await testEngine() })
afterAll(() => engine.stop())
afterEach(() => { vi.restoreAllMocks() })

let source: string
let dest: string
beforeEach(() => { source = tempDir(); dest = tempDir() })

const md5 = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')
/** Serves "name.format" for exports and "name" for originals, from the source folder. */
const provider: Provider = {
  ...treeProvider({}),
  fetchCall: (e, format, file) => copyFile(REAL_COPY + source, format === 'original' ? e.name : `${e.name}.${format}`, file)
}
let saves: { item: PlannedItem; record: CopyRecord | null }[]
function context(over: Partial<CopyContext> = {}): CopyContext {
  saves = []
  return {
    client: engine.client, provider, destRoot: dest, tag: 't1', platform: process.platform === 'win32' ? 'win32' : 'darwin',
    signal: new AbortController().signal, commit: (i, record) => { saves.push({ item: i, record }) }, ...over
  }
}
function original(name: string, data: string | Buffer, relPath = name): PlannedItem {
  writeFileSync(join(source, name), data)
  const e = entry({ name, size: Buffer.byteLength(data), hashes: { md5: md5(data) } })
  return item('i1', { entry: e, outputs: [{ format: 'original', relPath, state: 'pending', check: null, error: null }] })
}
function google(name: string, files: Partial<Record<Format, Buffer>>): PlannedItem {
  for (const [format, data] of Object.entries(files)) writeFileSync(join(source, `${name}.${format}`), data)
  return item('i2', {
    entry: entry({ name, kind: 'googleDoc', size: null }),
    outputs: (['docx', 'pdf'] as const).map((format) => ({ format, relPath: `${name}.${format}`, state: 'pending', check: null, error: null }))
  })
}

test('never overwrites a file at the final name', async () => {
  writeFileSync(join(dest, 'new'), 'new'); writeFileSync(join(dest, 'old'), 'old')
  expect(await place(join(dest, 'new'), join(dest, 'old'))).toBe('nameTaken')
  expect(readFileSync(join(dest, 'old'), 'utf8')).toBe('old')
  expect(await place(join(dest, 'new'), join(dest, 'free'))).toBe('placed')
  expect(readdirSync(dest).sort()).toEqual(['free', 'old'])
})

test('never overwrites on drives without hard links, such as exFAT', async () => {
  vi.spyOn(fsp, 'link').mockRejectedValue(Object.assign(new Error('no links'), { code: 'ENOTSUP' }))
  writeFileSync(join(dest, 'new'), 'new'); writeFileSync(join(dest, 'old'), 'old')
  utimesSync(join(dest, 'new'), new Date(), new Date('2020-01-01T00:00:00Z'))
  expect(await place(join(dest, 'new'), join(dest, 'old'))).toBe('nameTaken')
  expect(readFileSync(join(dest, 'old'), 'utf8')).toBe('old')
  expect(await place(join(dest, 'new'), join(dest, 'free'))).toBe('placed')
  expect(statSync(join(dest, 'free')).mtime.toISOString()).toBe('2020-01-01T00:00:00.000Z')
  expect(readdirSync(dest).sort()).toEqual(['free', 'old'])
})

test('copies and verifies a file, keeping its date', async () => {
  const done = await copyItem(context(), original('a.txt', 'hello', 'Deep/Er/a.txt'))
  expect(done).toMatchObject({ state: 'copied', outputs: [{ state: 'copied', check: 'verified' }] })
  expect(readFileSync(join(dest, 'Deep/Er/a.txt'), 'utf8')).toBe('hello')
  expect(Math.abs(statSync(join(dest, 'Deep/Er/a.txt')).mtimeMs - Date.parse('2026-01-02T03:04:05Z'))).toBeLessThan(2000)
  expect(saves.find((s) => s.record)?.record).toMatchObject({ itemKey: 'key-a.txt', outputs: [{ relPath: 'Deep/Er/a.txt', size: 5 }] })
})

test('copies an empty file', async () => {
  expect(await copyItem(context(), original('empty.txt', ''))).toMatchObject({ state: 'copied' })
  expect(statSync(join(dest, 'empty.txt')).size).toBe(0)
})

test('saves under exactly the planned name, including look-alike characters and long paths', async () => {
  const long = `${'d'.repeat(120)}/${'e'.repeat(120)}/what：is？this ‛ ％.txt`
  expect(await copyItem(context(), original('a.txt', 'hello', long))).toMatchObject({ state: 'copied' })
  expect(readdirSync(join(dest, 'd'.repeat(120), 'e'.repeat(120)))).toEqual(['what：is？this ‛ ％.txt'])
  const inside = await copyItem(context(), original('b.txt', 'hello', 'Q：A/b.txt'))
  expect(inside.state).toBe('copied')
  expect(readdirSync(dest).sort()).toEqual(['Q：A', 'd'.repeat(120)].sort())
})

test('takes the next number if the name was used after planning', async () => {
  writeFileSync(join(dest, 'Plan.txt'), 'someone else')
  const done = await copyItem(context(), original('Plan.txt', 'mine'))
  expect(done).toMatchObject({ state: 'copied', outputs: [{ relPath: 'Plan (2).txt' }] })
  expect(done.notes).toContain('Saved as "Plan (2).txt"')
  expect(readFileSync(join(dest, 'Plan.txt'), 'utf8')).toBe('someone else')
})

test('recognizes its own file after a crash just before saving', async () => {
  writeFileSync(join(dest, 'a.txt'), 'hello')
  const done = await copyItem(context(), original('a.txt', 'hello'))
  expect(done).toMatchObject({ state: 'copied', outputs: [{ relPath: 'a.txt', check: 'verified' }] })
  expect(readdirSync(dest)).toEqual(['a.txt'])
})

test('creates a folder', async () => {
  const f = item('i3', { entry: entry({ name: 'Empty', kind: 'folder' }), outputs: [{ format: 'original', relPath: 'A/Empty', state: 'pending', check: null, error: null }] })
  expect((await copyItem(context(), f)).state).toBe('copied')
  expect(statSync(join(dest, 'A/Empty')).isDirectory()).toBe(true)
  expect(saves.at(-1)?.record?.outputs[0]?.relPath).toBe('A/Empty')
})

test('exports both formats', async () => {
  const done = await copyItem(context(), google('Plan', { docx: docx(), pdf: pdf() }))
  expect(done.outputs.map((o) => [o.state, o.check])).toEqual([['copied', 'exported'], ['copied', 'exported']])
})

test('keeps the good export when the other fails', async () => {
  const done = await copyItem(context(), google('Plan', { docx: docx() }))
  expect(done).toMatchObject({ state: 'failed', outputs: [{ state: 'copied' }, { state: 'failed', error: 'It was moved or deleted at the source.' }] })
  expect(done.notes).toContain('The PDF is missing.')
  expect(readdirSync(dest)).toEqual(['Plan.docx'])
  expect(saves.flatMap((s) => s.record?.outputs ?? []).map((o) => o.format)).toEqual(['docx'])
})

test('does not fetch what is already done', async () => {
  const plan = google('Plan', { pdf: pdf() })
  plan.outputs[0]!.state = 'skipped'
  expect((await copyItem(context(), plan)).state).toBe('copied')
  expect(readdirSync(dest)).toEqual(['Plan.pdf'])
})

test('removes a copy that does not match', async () => {
  const wrong = original('a.txt', 'hello')
  wrong.entry.hashes = { md5: md5('something else') }
  const done = await copyItem(context(), wrong)
  expect(done).toMatchObject({ state: 'failed', outputs: [{ error: 'It changed during the copy or arrived damaged. Use Copy again to fetch the latest version.' }] })
  expect(readdirSync(dest)).toEqual([])
})

test('leaves nothing unfinished after stopping', async () => {
  await engine.client.call('core/bwlimit', { rate: '1M' }, (await import('zod')).z.unknown())
  const cancel = new AbortController()
  const copying = copyItem(context({ signal: cancel.signal }), original('big.bin', Buffer.alloc(20_000_000, 7)))
  setTimeout(() => cancel.abort(), 400)
  await expect(copying).rejects.toThrow()
  await engine.client.call('core/bwlimit', { rate: 'off' }, (await import('zod')).z.unknown())
  expect(readdirSync(dest)).toEqual([])
})

test('does not rebuild a destination that has gone away', async () => {
  const gone = join(dest, 'unplugged')
  await expect(copyItem(context({ destRoot: gone }), original('a.txt', 'hello'))).rejects.toMatchObject({ reason: 'destinationMissing' })
  expect(existsSync(gone)).toBe(false)
})

test('passes on problems that affect the whole transfer', async () => {
  const offline: Provider = { ...provider, fetchCall: () => ({ method: 'operations/copyfile', params: { srcFs: ':webdav,url="http://127.0.0.1:9/":', srcRemote: 'x', dstFs: dest, dstRemote: 'x' } }) }
  await expect(copyItem(context({ provider: offline }), original('a.txt', 'x'))).rejects.toThrow()
})

const check = (data: string | Buffer, format: Format, e: SourceEntry = entry({ kind: 'googleDoc', size: null })) => {
  const file = join(dest, 'x.part')
  writeFileSync(file, data)
  return verify(engine.client, file, e, format, 'md5')
}

test('says how each copy was checked', async () => {
  expect(await check('hello', 'original', entry({ size: 5, hashes: { md5: md5('hello') } }))).toBe('verified')
  expect(await check('hello', 'original', entry({ size: 5 }))).toBe('sizeMatched')
  expect(await check(docx(), 'docx')).toBe('exported')
  expect(await check(pdf(), 'pdf')).toBe('exported')
  expect(await check('<?xml version="1.0"?><svg xmlns="x"></svg>', 'svg')).toBe('exported')
  expect(await check('<html></html>', 'html')).toBe('exported')
})

test.each<[string, string | Buffer, Format, SourceEntry?]>([
  ['wrong size', 'hell', 'original', entry({ size: 5 })],
  ['wrong contents', 'hellO', 'original', entry({ size: 5, hashes: { md5: md5('hello') } })],
  ['empty export', '', 'pdf'],
  ['cut-off Office file', docx().subarray(0, 60), 'docx'],
  ['ordinary zip', zip('readme.txt', 'x'), 'docx'],
  ['error page named PDF', '<html>Sorry</html>', 'pdf'],
  ['cut-off PDF', pdf().subarray(0, 30), 'pdf'],
  ['error page named SVG', '<html>Sorry</html>', 'svg']
])('rejects: %s', async (_name, data, format, e) => {
  await expect(check(data, format, e)).rejects.toBeInstanceOf(CheckFailed)
})
