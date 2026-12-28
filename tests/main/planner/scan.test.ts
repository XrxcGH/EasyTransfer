import { expect, test } from 'vitest'
import { EngineError } from '../../../src/main/engine/client'
import { scan, type Scanned } from '../../../src/main/planner/scan'
import type { SourceEntry } from '../../../src/shared/types'
import { fakeClient } from '../../helpers/fake-client'
import { entry } from '../../helpers/items'
import { treeProvider } from '../../helpers/tree'

const folder = (name: string, key = name): SourceEntry => entry({ name, key, kind: 'folder', size: null })
const client = fakeClient(() => ({}))
const paths = (found: Scanned[]): string[] =>
  found.filter((f) => !f.error).map((f) => [...f.parents, f.entry].map((e) => e.name).join('/')).sort()
async function run(tree: Record<string, SourceEntry[] | Error>, selection: { entry: SourceEntry; parents: SourceEntry[] }[], signal = new AbortController().signal) {
  const found: Scanned[] = []
  for await (const item of scan(treeProvider(tree), () => client, selection, signal, () => {}, 'a1')) found.push(item)
  return found
}
const top = folder('Top')

test('finds nested and empty folders', async () => {
  const found = await run({ Top: [folder('Empty'), folder('Sub')], Empty: [], Sub: [entry({ name: 'a.txt' })] }, [{ entry: top, parents: [] }])
  expect(paths(found)).toEqual(['Top', 'Top/Empty', 'Top/Sub', 'Top/Sub/a.txt'])
})

test('counts a file once when its folder is also selected', async () => {
  const a = entry({ name: 'a.txt' })
  const found = await run({ Top: [a] }, [{ entry: a, parents: [top] }, { entry: top, parents: [] }])
  expect(paths(found)).toEqual(['Top', 'Top/a.txt'])
})

test('keeps same-named folders apart', async () => {
  const found = await run({ Top: [folder('Twin', 'A'), folder('Twin', 'B')], A: [entry({ name: 'x', key: '1' })], B: [entry({ name: 'x', key: '2' })] },
    [{ entry: top, parents: [] }])
  expect(paths(found)).toEqual(['Top', 'Top/Twin', 'Top/Twin', 'Top/Twin/x', 'Top/Twin/x'])
})

test('stops and reports a folder that contains itself', async () => {
  const found = await run({ Top: [folder('Sub')], Sub: [folder('Back', 'Top')] }, [{ entry: top, parents: [] }])
  expect(found.filter((f) => f.error).map((f) => [f.entry.name, f.error])).toEqual([['Back', 'This shortcut leads back to a folder that contains it.']])
})

test('reports one unreadable folder and continues', async () => {
  const found = await run({ Top: [folder('Bad'), folder('Good')], Bad: new EngineError(500, 'forbidden'), Good: [entry({ name: 'a.txt' })] },
    [{ entry: top, parents: [] }])
  expect(paths(found)).toContain('Top/Good/a.txt')
  expect(found.filter((f) => f.error).map((f) => f.entry.name)).toEqual(['Bad'])
})

test('stops for a problem that affects everything', async () => {
  await expect(run({ Top: new EngineError(500, 'invalid_grant') }, [{ entry: top, parents: [] }])).rejects.toThrow('sign in again')
})

test('can be canceled', async () => {
  const cancel = new AbortController()
  cancel.abort()
  await expect(run({ Top: [] }, [{ entry: top, parents: [] }], cancel.signal)).rejects.toThrow()
})

test('reads a chosen file again, so a later copy sees its edits', async () => {
  const chosen = entry({ name: 'a.txt', modified: '2026-01-01T00:00:00Z', size: 1 })
  const edited = { ...chosen, modified: '2026-02-02T00:00:00Z', size: 2 }
  const found = await run({ Top: [edited] }, [{ entry: chosen, parents: [top] }])
  expect(found).toEqual([{ entry: edited, parents: [top] }])
})

test('reports a chosen file that is gone', async () => {
  const found = await run({ Top: [] }, [{ entry: entry({ name: 'a.txt' }), parents: [top] }])
  expect(found.map((f) => f.error)).toEqual(['It was moved or deleted at the source.'])
})
