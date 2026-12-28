import type { Selected, SourceEntry } from '../shared/types'

export type Tick = 'on' | 'off' | 'part'
interface Node { id: string; entry: SourceEntry; parent: string | null }

/**
 * The browsed folders and what is ticked. Never changed in place.
 * An ID is the keys from the top down, because names can repeat in Google Drive.
 */
export class Tree {
  private constructor(
    private readonly nodes: ReadonlyMap<string, Node>,
    private readonly children: ReadonlyMap<string, readonly string[]>,
    /** Only the topmost ticked items. Everything inside a ticked folder counts as ticked. */
    private readonly ticked: ReadonlySet<string>
  ) {}

  static of(roots: SourceEntry[]): Tree { return new Tree(new Map(), new Map(), new Set()).withChildren('', roots) }

  withChildren(parent: string, entries: SourceEntry[]): Tree {
    const nodes = new Map(this.nodes)
    const ids = [...new Set(entries.map((entry) => {
      const id = parent ? `${parent}\n${entry.key}` : entry.key
      nodes.set(id, { id, entry, parent: parent || null })
      return id
    }))]
    return new Tree(nodes, new Map(this.children).set(parent, ids), this.ticked)
  }

  /** Replaces the listings after a refresh. Ticks stay, except for what is gone. Folders that weren't listed again are read when next opened. */
  refreshed(lists: ReadonlyMap<string, SourceEntry[]>): Tree {
    const fresh = [...lists].reduce((tree, [parent, entries]) => tree.withChildren(parent, entries), new Tree(this.nodes, new Map(), this.ticked) as Tree)
    const gone = [...lists.keys()].flatMap((parent) => (this.children.get(parent) ?? []).filter((id) => !fresh.children.get(parent)!.includes(id)))
    return new Tree(fresh.nodes, fresh.children, new Set([...this.ticked].filter((t) => !gone.some((id) => t === id || t.startsWith(`${id}\n`)))))
  }

  has(id: string): boolean { return this.nodes.has(id) }
  get tickedIds(): string[] { return [...this.ticked] }
  entry(id: string): SourceEntry { return this.nodes.get(id)!.entry }
  /** Undefined until the folder has been opened. */
  childrenOf(id: string): readonly string[] | undefined { return this.children.get(id) }

  private above(id: string): string[] {
    if (!this.nodes.has(id)) { // from a scan list, in a folder that hasn't been opened
      const keys = id.split('\n')
      return keys.slice(1).map((_, n) => keys.slice(0, n + 1).join('\n'))
    }
    const chain: string[] = []
    for (let at = this.nodes.get(id)?.parent ?? null; at !== null; at = this.nodes.get(at)?.parent ?? null) chain.unshift(at)
    return chain
  }

  tick(id: string): Tick {
    if (this.ticked.has(id) || this.above(id).some((a) => this.ticked.has(a))) return 'on'
    for (const t of this.ticked) if (t.startsWith(`${id}\n`)) return 'part'
    return 'off'
  }

  toggle(id: string): Tree {
    const ticked = new Set(this.ticked)
    if (this.tick(id) !== 'on') {
      for (const t of ticked) if (t.startsWith(`${id}\n`)) ticked.delete(t)
      ticked.add(id)
    } else if (!ticked.delete(id)) {
      // A folder above is ticked. Tick its other contents instead, all the way down to this item.
      const chain = [...this.above(id), id]
      const from = chain.findIndex((a) => ticked.has(a))
      ticked.delete(chain[from]!)
      for (let n = from; n < chain.length - 1; n++) {
        for (const sibling of this.children.get(chain[n]!) ?? []) if (sibling !== chain[n + 1]) ticked.add(sibling)
      }
    }
    return new Tree(this.nodes, this.children, ticked)
  }

  get empty(): boolean { return this.ticked.size === 0 }
  selection(): Selected[] {
    return [...this.ticked].map((id) => ({ entry: this.entry(id), parents: this.above(id).map((a) => this.entry(a)) }))
  }
}
