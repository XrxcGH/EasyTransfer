import type { Format, PlannedItem, SourceEntry, Transfer } from '../../src/shared/types'

export function entry(over: Partial<SourceEntry> = {}): SourceEntry {
  const name = over.name ?? 'plan.txt'
  return {
    key: `key-${name}`, name, kind: 'file', location: { fs: 'test:', remote: name, id: null }, size: 10,
    modified: '2026-01-02T03:04:05.000Z', hashes: {}, mimeType: 'text/plain', webUrl: null, ...over
  }
}

export function item(id: string, over: Partial<PlannedItem> = {}, format: Format = 'original'): PlannedItem {
  const source = over.entry ?? entry({ name: `${id}.txt` })
  return {
    id, entry: source, sourcePath: source.name, state: 'pending', notes: [],
    outputs: [{ format, relPath: source.name, state: 'pending', check: null, error: null }], ...over
  }
}

export function transfer(over: Partial<Transfer> = {}): Transfer {
  return {
    id: 't1', accountId: 'a1', accountLabel: 'Team files', selection: [], destRoot: 'D:/Backups/One', formats: { office: true, pdf: true },
    state: 'planned', pauseReason: null, createdAt: '2026-01-01T00:00:00.000Z', ...over
  }
}
