import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openStore } from '../../src/main/store'
import type { PlannedItem } from '../../src/shared/types'
import { tempDir } from '../helpers/engine'
import { entry, item, transfer } from '../helpers/items'

const file = (): string => join(tempDir(), 'data.sqlite')

test('survives reopening', () => {
  const path = file()
  const store = openStore(path)
  store.accounts.save({ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' })
  store.transfers.create(transfer(), [item('1'), item('2')])
  store.transfers.saveItem('t1', item('1', { state: 'copied', notes: ['Renamed'] }))
  store.close()
  const again = openStore(path)
  expect(again.accounts.list()).toEqual([{ id: 'a1', service: 'drive', label: 'Team files', status: 'ok' }])
  expect(again.transfers.get('t1')).toEqual(transfer())
  expect(again.transfers.counts('t1')).toEqual({ pending: 1, copying: 0, copied: 1, skipped: 0, unsupported: 0, failed: 0 })
  expect(again.transfers.items('t1', { offset: 0, limit: 10 })[0]?.notes).toEqual(['Renamed'])
  again.close()
})

test('running transfers reopen as paused', () => {
  const path = file()
  const store = openStore(path)
  store.transfers.create(transfer(), [item('1', { state: 'copying' })])
  store.transfers.setState('t1', 'running', null)
  store.close()
  const again = openStore(path)
  expect(again.transfers.get('t1')).toMatchObject({ state: 'paused', pauseReason: null })
  expect([...again.transfers.pending('t1')].map((i) => i.state)).toEqual(['pending'])
  again.close()
})

test('gives items in the planned order, a page at a time', () => {
  const store = openStore(file())
  store.transfers.create(transfer(), ['c', 'a', 'b'].map((id) => item(id, id === 'a' ? { state: 'failed' } : {})))
  expect(store.transfers.items('t1', { offset: 1, limit: 2 }).map((i) => i.id)).toEqual(['a', 'b'])
  expect(store.transfers.items('t1', { offset: 0, limit: 9, state: 'failed' }).map((i) => i.id)).toEqual(['a'])
  store.close()
})

test('pending can be read while items are being saved', () => {
  const store = openStore(file())
  store.transfers.create(transfer(), Array.from({ length: 1200 }, (_, n) => item(`i${n}`)))
  const seen: string[] = []
  for (const next of store.transfers.pending('t1')) {
    seen.push(next.id)
    store.transfers.saveItem('t1', { ...next, state: 'copied' })
  }
  expect(new Set(seen).size).toBe(1200)
  store.close()
})

test('keeps copy records apart by destination, newest first', () => {
  const store = openStore(file())
  const record = (modified: string) => ({ service: 'drive' as const, itemKey: 'k', sourcePath: 'a.txt', modified, hashes: {}, outputs: [] })
  store.records.save('D:/One', record('1'))
  store.records.save('D:/One', record('2'))
  store.records.save('D:/Two', record('3'))
  expect(store.records.find('D:/One', 'drive', 'k').map((r) => r.modified)).toEqual(['2', '1'])
  expect(store.records.find('D:/One', 'dropbox', 'k')).toEqual([])
  store.close()
})

test('saves an item and its record together or not at all', () => {
  const store = openStore(file())
  store.transfers.create(transfer(), [item('1')])
  expect(() => store.together(() => {
    store.transfers.saveItem('t1', item('1', { state: 'copied' }))
    throw new Error('power cut')
  })).toThrow('power cut')
  expect(store.transfers.counts('t1').pending).toBe(1)
  store.close()
})

test('handles 100,000 items', () => {
  const store = openStore(file())
  const began = Date.now()
  store.transfers.create(transfer(), Array.from({ length: 100_000 }, (_, n) => item(`i${n}`)))
  expect(store.transfers.counts('t1').pending).toBe(100_000)
  expect(Date.now() - began).toBeLessThan(10_000)
  store.close()
})

test('sizes leave out what is not going to be copied', () => {
  const store = openStore(file())
  const sized = (id: string, size: number, state: PlannedItem['state']) => item(id, { state, entry: entry({ name: id, size }) })
  store.transfers.create(transfer(), [sized('a', 100, 'copied'), sized('b', 200, 'pending'), sized('c', 400, 'failed'), sized('d', 800, 'unsupported'), sized('e', 1600, 'skipped')])
  expect(store.transfers.sizes('t1')).toEqual({ bytesDone: 100, bytesKnown: 300 })
  store.close()
})
