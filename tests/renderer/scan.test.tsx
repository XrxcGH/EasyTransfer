// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { Choose } from '../../src/renderer/screens/Choose'
import { squares } from '../../src/renderer/treemap'
import { Tree } from '../../src/renderer/tree'
import type { ScanRow, SourceEntry } from '../../src/shared/types'
import { entry } from '../helpers/items'
import { fakeApi, planResult, show } from './setup'

const dir = (name: string): SourceEntry => entry({ name, key: name, kind: 'folder', size: null })
const file = (name: string, size = 10, modified = '2026-01-02T03:04:05.000Z'): SourceEntry => entry({ name, key: name, size, modified })
const line = (id: string, e: SourceEntry, bytes: number, files = 1, over: Partial<ScanRow> = {}): ScanRow => ({ id, entry: e, bytes, files, unknownSizes: 0, unreadable: false, partial: false, ...over })
const inFolder = [file('a.txt', 10, '2026-03-01T00:00:00Z'), dir('Photos'), file('z.zip', 500)]

function scanned() {
  const api = fakeApi()
  api.browse.roots.mockResolvedValue([dir('Drive')] as never)
  api.browse.list.mockImplementation((async (_id: string, f: SourceEntry) => (f.key === 'Drive' ? inFolder : [file('p.jpg', 1490)])) as never)
  api.scan.start.mockResolvedValue({ files: 3, folders: 2, bytes: 2000, unknownSizes: 0, unreadable: 1 })
  api.scan.inside.mockImplementation((async (_a: string, id: string) => (id === '' ? [line('Drive', dir('Drive'), 2000, 3)]
    : id === 'Drive' ? [line('Drive\nPhotos', dir('Photos'), 1490), line('Drive\nz.zip', file('z.zip', 500), 500), line('Drive\na.txt', file('a.txt'), 10)]
    : [line('Drive\nPhotos\np.jpg', file('p.jpg', 1490), 1490)])) as never)
  api.scan.files.mockResolvedValue({ rows: [{ id: 'Drive\nPhotos\np.jpg', path: 'Drive/Photos/p.jpg', entry: file('p.jpg', 1490) }], total: 1, bytes: 1490 } as never)
  api.scan.types.mockResolvedValue([{ type: '.jpg', files: 1, bytes: 1490 }, { type: '.zip', files: 1, bytes: 500 }] as never)
  api.scan.total.mockResolvedValue({ files: 2, bytes: 1500, unknownSizes: 1, missing: 0 })
  const onPlanned = vi.fn()
  return { api, onPlanned, ...show(<Choose api={api} onPlanned={onPlanned} onAccounts={() => {}} />) }
}
type Shown = ReturnType<typeof scanned>
async function scan({ user }: Shown): Promise<void> {
  await user.click(await screen.findByRole('button', { name: 'Scan whole account' }))
  await screen.findByText(/3 files, 2 KB/)
}
const tab = (name: string) => screen.getByRole('tab', { name })
const names = () => screen.getAllByRole('treeitem').map((i) => i.getAttribute('aria-label'))

test('scans the ticked items, or everything when nothing is ticked', async () => {
  const s = scanned()
  await scan(s)
  expect(s.api.scan.start).toHaveBeenCalledWith('a1', [])
  expect(document.body.textContent).toContain("1 folder couldn't be opened")
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive' }))
  await s.user.click(screen.getByRole('button', { name: 'Scan ticked items' }))
  await waitFor(() => { expect(s.api.scan.start).toHaveBeenLastCalledWith('a1', [{ entry: dir('Drive'), parents: [] }]) })
})

test('folders show their size, share, and number of files, and can be sorted', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(screen.getByRole('button', { name: 'Open Drive' }))
  const photos = await screen.findByRole('treeitem', { name: 'Photos' })
  await waitFor(() => { expect(photos.textContent).toMatch(/1 file.*75%.*1\.5 KB/) })
  expect(names()).toEqual(['Drive', 'a.txt', 'Photos', 'z.zip'])
  await s.user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Size')
  expect(names()).toEqual(['Drive', 'Photos', 'z.zip', 'a.txt'])
  await s.user.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'Newest')
  expect(names()[1]).toBe('a.txt')
})

test('a partly scanned folder does not show the part as its whole size', async () => {
  const s = scanned()
  s.api.scan.inside.mockImplementation((async (_a: string, id: string) => (id === '' ? [line('Drive', dir('Drive'), 1490, 1, { partial: true })] : id === 'Drive' ? [line('Drive\nPhotos', dir('Photos'), 1490)] : [])) as never)
  await scan(s)
  await s.user.click(screen.getByRole('button', { name: 'Open Drive' }))
  const photos = await screen.findByRole('treeitem', { name: 'Photos' })
  await waitFor(() => { expect(photos.textContent).toContain('1.5 KB') })
  expect(photos.textContent).not.toContain('%')
  expect(screen.getByRole('treeitem', { name: 'Drive' }).textContent).toBe('Drive')
})

test('the other tabs ask for a scan first', async () => {
  const s = scanned()
  await screen.findByRole('button', { name: 'Scan whole account' })
  for (const name of ['Files', 'Types', 'Duplicates', 'Map']) {
    await s.user.click(tab(name))
    expect(screen.getByRole('tabpanel').textContent).toContain('Scan this account to see')
  }
  expect(s.api.scan.files).not.toHaveBeenCalled()
})

test('a file ticked in the list is ticked in the tree, and can be unticked there', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Files'))
  await s.user.click(await screen.findByRole('checkbox', { name: 'Choose Drive/Photos/p.jpg' }))
  await waitFor(() => { expect(screen.getByRole('checkbox', { name: 'Choose Drive/Photos/p.jpg' })).toHaveProperty('checked', true) })
  await s.user.click(tab('Folders'))
  expect(screen.getByRole('treeitem', { name: 'Drive' }).getAttribute('aria-checked')).toBe('mixed')
  // Ticking the whole drive and then unticking one deep file keeps its neighbors.
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive' }))
  await s.user.click(tab('Files'))
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive/Photos/p.jpg' }))
  await s.user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await s.user.click(await screen.findByRole('button', { name: 'Review copy' }))
  const [request] = (s.api.plan.create.mock.calls as unknown as [{ selection: { entry: SourceEntry }[] }][])[0]!
  expect(request.selection.map((x) => x.entry.name).sort()).toEqual(['a.txt', 'z.zip'])
})

test('ticks made while a listed file is being ticked are kept', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(screen.getByRole('button', { name: 'Open Drive' }))
  await screen.findByRole('treeitem', { name: 'z.zip' })
  let answer: (inside: SourceEntry[]) => void = () => {}
  s.api.browse.list.mockImplementation((() => new Promise((done) => { answer = done })) as never)
  await s.user.click(tab('Files'))
  await s.user.click(await screen.findByRole('checkbox', { name: 'Choose Drive/Photos/p.jpg' }))
  await s.user.click(tab('Folders'))
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose z.zip' }))
  answer([file('p.jpg', 1490), file('q.jpg')])
  await waitFor(() => { expect(screen.getByRole('treeitem', { name: 'Photos' }).getAttribute('aria-checked')).toBe('mixed') })
  expect(screen.getByRole('checkbox', { name: 'Choose z.zip' })).toHaveProperty('checked', true)
})

test('unticking a listed file during a refresh keeps the files beside it', async () => {
  const s = scanned()
  s.api.browse.list.mockImplementation((async (_id: string, f: SourceEntry) => (f.key === 'Drive' ? inFolder : [file('p.jpg', 1490), dir('Sub')])) as never)
  await scan(s)
  await s.user.click(screen.getByRole('button', { name: 'Open Drive' }))
  await s.user.click(await screen.findByRole('button', { name: 'Open Photos' }))
  await screen.findByRole('treeitem', { name: 'p.jpg' })
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Photos' }))
  await s.user.click(screen.getByRole('button', { name: 'Close Photos' }))
  // Photos holds a folder that hasn't been read, so unticking a file in it has to wait for the service.
  const waiting: { folder: string; answer(inside: SourceEntry[]): void }[] = []
  s.api.browse.list.mockImplementation(((_id: string, f: SourceEntry) => new Promise((answer) => { waiting.push({ folder: f.key, answer }) })) as never)
  await s.user.click(screen.getByRole('button', { name: 'Refresh' }))
  s.api.scan.files.mockResolvedValue({ rows: [{ id: 'Drive\nPhotos\nSub\nx.jpg', path: 'x', entry: file('x.jpg') }], total: 1, bytes: 10 } as never)
  await s.user.click(tab('Files'))
  await s.user.click(await screen.findByRole('checkbox', { name: 'Choose x' }))
  waiting.find((w) => w.folder === 'Drive')!.answer(inFolder) // the refresh, which forgets what is in Photos
  await waitFor(() => { expect(waiting.some((w) => w.folder === 'Sub')).toBe(true) })
  waiting.find((w) => w.folder === 'Sub')!.answer([file('x.jpg'), file('y.jpg')])
  await waitFor(() => { expect(screen.getByRole('checkbox', { name: 'Choose x' })).toHaveProperty('checked', false) })
  await s.user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await s.user.click(await screen.findByRole('button', { name: 'Review copy' }))
  const [request] = (s.api.plan.create.mock.calls as unknown as [{ selection: { entry: SourceEntry }[] }][])[0]!
  expect(request.selection.map((x) => x.entry.name).sort()).toEqual(['p.jpg', 'y.jpg'])
})

test('a type filter still shows when a new scan has none of that type', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Types'))
  await s.user.click(await screen.findByRole('button', { name: 'Show .zip files' }))
  s.api.scan.types.mockResolvedValue([{ type: '.jpg', files: 1, bytes: 1490 }] as never)
  await s.user.click(screen.getByRole('button', { name: 'Scan whole account' }))
  await waitFor(() => { expect(s.api.scan.types).toHaveBeenCalledTimes(3) })
  expect(screen.getByRole('combobox', { name: 'Type' })).toHaveProperty('value', '.zip')
})

test('filters stay after a look at another tab', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Files'))
  await s.user.type(screen.getByRole('textbox', { name: 'Name' }), '*.jpg')
  await s.user.click(tab('Map'))
  await s.user.click(tab('Files'))
  expect(screen.getByRole('textbox', { name: 'Name' })).toHaveProperty('value', '*.jpg')
})

test('the rest of a large group of duplicates can be shown', async () => {
  const s = scanned()
  const copies = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `Drive\nc${from + i}`, path: `Drive/c${from + i}`, entry: file(`c${from + i}`) }))
  s.api.scan.duplicates.mockResolvedValue({ total: 1, spare: 20, groups: [{ size: 10, count: 3, certain: true, files: copies(0, 2) }] } as never)
  s.api.scan.sameFiles.mockResolvedValue(copies(2, 1) as never)
  await scan(s)
  await s.user.click(tab('Duplicates'))
  expect(await screen.findByText(/3 files, 10 bytes each/)).toBeTruthy()
  await s.user.click(screen.getByRole('button', { name: 'Show more files' }))
  expect(await screen.findByRole('checkbox', { name: 'Choose Drive/c2' })).toBeTruthy()
  expect(s.api.scan.sameFiles).toHaveBeenCalledWith('a1', 0, 2)
  expect(screen.queryByRole('button', { name: 'Show more files' })).toBeNull()
})

test('filters are sent to the scan', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Files'))
  await s.user.type(screen.getByRole('textbox', { name: 'Name' }), '*.jpg')
  await s.user.type(screen.getByRole('spinbutton', { name: 'At least (MB)' }), '1.5')
  await waitFor(() => { expect(s.api.scan.files).toHaveBeenLastCalledWith('a1', { name: '*.jpg', smallest: 1_500_000, largest: null, after: null, before: null, type: null, sort: 'size' }, 0) })
})

test('a type can be shown or left out, and the copy respects it', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Types'))
  await s.user.click(await screen.findByRole('button', { name: 'Leave out .zip' }))
  expect(await screen.findByRole('button', { name: 'Include .zip' })).toBeTruthy()
  await s.user.click(screen.getByRole('button', { name: 'Show .jpg files' }))
  await waitFor(() => { expect(s.api.scan.files).toHaveBeenLastCalledWith('a1', expect.objectContaining({ type: '.jpg' }), 0) })
  await s.user.type(screen.getByRole('textbox', { name: 'Leave out' }), '*.tmp, *.bak')
  await s.user.click(tab('Folders'))
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive' }))
  await s.user.click(screen.getByRole('button', { name: 'Choose folder' }))
  await s.user.click(await screen.findByRole('button', { name: 'Review copy' }))
  await waitFor(() => { expect(s.onPlanned).toHaveBeenCalledWith(planResult()) })
  expect(s.api.plan.create).toHaveBeenCalledWith(expect.objectContaining({ leaveOut: { patterns: ['*.tmp', '*.bak'], types: ['.zip'] } }))
})

test('the chosen total appears next to the free space', async () => {
  const s = scanned()
  await scan(s)
  s.api.plan.freeBytes.mockResolvedValue(1000)
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive' }))
  await s.user.click(screen.getByRole('button', { name: 'Choose folder' }))
  expect(await screen.findByText('At least 1.5 KB in 2 files')).toBeTruthy()
  expect(await screen.findByText(/more than the 1 KB free/)).toBeTruthy()
})

test('duplicates are grouped, guesses are marked, and nothing is unticked', async () => {
  const s = scanned()
  s.api.scan.duplicates.mockResolvedValue({ total: 2, spare: 500, groups: [
    { size: 500, count: 2, certain: true, files: [{ id: 'Drive\nz.zip', path: 'Drive/z.zip', entry: file('z.zip', 500) }, { id: 'Drive\nPhotos\nz.zip', path: 'Drive/Photos/z.zip', entry: file('z.zip', 500) }] },
    { size: 10, count: 2, certain: false, files: [{ id: 'Drive\na.txt', path: 'Drive/a.txt', entry: file('a.txt') }, { id: 'Drive\nPhotos\na.txt', path: 'Drive/Photos/a.txt', entry: file('a.txt') }] }] } as never)
  await scan(s)
  await s.user.click(screen.getByRole('checkbox', { name: 'Choose Drive' }))
  await s.user.click(tab('Duplicates'))
  expect(await screen.findByText('Might match')).toBeTruthy()
  for (const box of within(screen.getByRole('tabpanel')).getAllByRole('checkbox')) expect(box).toHaveProperty('checked', true)
})

test('the map opens folders and leads back', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(tab('Map'))
  await s.user.click(await screen.findByRole('button', { name: 'Open Drive, 2 KB, 100%' }))
  await s.user.click(await screen.findByRole('button', { name: 'Open Photos, 1.5 KB, 75%' }))
  expect(await screen.findByRole('img', { name: 'p.jpg, 1.5 KB, 100%' })).toBeTruthy()
  await s.user.click(within(screen.getByRole('navigation', { name: 'Folder path' })).getByRole('button', { name: 'Drive' }))
  expect(await screen.findByRole('button', { name: 'Open Photos, 1.5 KB, 75%' })).toBeTruthy()
})

test('changing the account discards the scan', async () => {
  const s = scanned()
  s.api.accounts.list.mockResolvedValue([{ id: 'a1', service: 'drive', label: 'First', status: 'ok' }, { id: 'a2', service: 'drive', label: 'Second', status: 'ok' }])
  s.unmount()
  const { user } = show(<Choose api={s.api} onPlanned={() => {}} onAccounts={() => {}} />)
  await scan({ ...s, user })
  await user.selectOptions(screen.getByRole('combobox', { name: 'Account' }), 'a2')
  expect(s.api.scan.discard).toHaveBeenCalled()
  expect(screen.queryByText(/3 files, 2 KB/)).toBeNull()
})

test('a scan can be canceled and exported', async () => {
  const s = scanned()
  await scan(s)
  await s.user.click(screen.getByRole('button', { name: 'Export scan' }))
  expect(s.api.scan.exportCsv).toHaveBeenCalledWith('a1')
  s.api.scan.start.mockImplementation(() => new Promise(() => {}))
  await s.user.click(screen.getByRole('button', { name: 'Scan whole account' }))
  await s.user.click(await screen.findByRole('button', { name: 'Cancel' }))
  expect(s.api.plan.cancel).toHaveBeenCalled()
})

test('map blocks fill the space in proportion, without overlapping', () => {
  const values = [600, 300, 200, 100, 50, 0.001]
  const blocks = squares(values, 160, 100)
  const total = values.reduce((a, b) => a + b)
  blocks.forEach((b, n) => { expect(b.width * b.height / 16_000).toBeCloseTo(values[n]! / total, 6) })
  for (const [n, a] of blocks.entries()) {
    expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= 160.001 && a.y + a.height <= 100.001).toBe(true)
    for (const b of blocks.slice(n + 1)) expect(a.x + a.width <= b.x + 1e-6 || b.x + b.width <= a.x + 1e-6 || a.y + a.height <= b.y + 1e-6 || b.y + b.height <= a.y + 1e-6).toBe(true)
  }
})

test('an item inside a ticked folder counts as ticked before its folder is opened', () => {
  const tree = Tree.of([dir('Drive')]).toggle('Drive')
  expect(tree.tick('Drive\nPhotos\np.jpg')).toBe('on')
})
