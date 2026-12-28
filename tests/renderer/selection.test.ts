import { expect, test } from 'vitest'
import { Tree } from '../../src/renderer/tree'
import type { SourceEntry } from '../../src/shared/types'
import { entry } from '../helpers/items'

const folder = (name: string, key = name): SourceEntry => entry({ name, key, kind: 'folder' })
function sample() {
  let tree = Tree.of([folder('A'), entry({ name: 'z.txt', key: 'z' })])
  tree = tree.withChildren('A', [folder('B'), entry({ name: '1', key: '1' }), entry({ name: '2', key: '2' })])
  return tree.withChildren('A\nB', [entry({ name: '3', key: '3' })])
}
const picked = (tree: Tree) => tree.selection().map((s) => [...s.parents, s.entry].map((e) => e.name).join('/'))

test('ticking a folder ticks everything inside', () => {
  const tree = sample().toggle('A')
  expect(['A', 'A\n1', 'A\nB\n3'].map((id) => tree.tick(id))).toEqual(['on', 'on', 'on'])
  expect(tree.tick('z')).toBe('off')
  expect(picked(tree)).toEqual(['A'])
})

test('unticking one item leaves its neighbors ticked and its folders partly ticked', () => {
  const tree = sample().toggle('A').toggle('A\nB\n3')
  expect(tree.tick('A')).toBe('part')
  expect(tree.tick('A\nB')).toBe('off')
  expect(picked(tree).sort()).toEqual(['A/1', 'A/2'])
})

test('ticking a partly ticked folder ticks all of it once', () => {
  expect(picked(sample().toggle('A\n1').toggle('A'))).toEqual(['A'])
})

test('a deep pick keeps the folders above it', () => {
  expect(picked(sample().toggle('A\nB\n3'))).toEqual(['A/B/3'])
})
