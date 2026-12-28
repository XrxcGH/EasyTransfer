import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Account, Format, ItemState, PauseReason, PlannedItem, ServiceId, Transfer, TransferState } from '../shared/types'

export interface CopyRecord {
  service: ServiceId
  itemKey: string
  sourcePath: string
  /** The source's modified date as seen during the scan. */
  modified: string
  hashes: Record<string, string>
  outputs: { format: Format; relPath: string; size: number; mtimeMs: number }[]
}

export interface Store {
  accounts: { list(): Account[]; save(account: Account): void; remove(id: string): void }
  transfers: {
    create(transfer: Transfer, items: PlannedItem[]): void
    get(id: string): Transfer
    list(): Transfer[]
    setState(id: string, state: TransferState, reason: PauseReason | null): void
    saveItem(id: string, item: PlannedItem): void
    items(id: string, page: { offset: number; limit: number; state?: ItemState }): PlannedItem[]
    counts(id: string): Record<ItemState, number>
    pending(id: string): Iterable<PlannedItem>
    /** Removes plans that were reviewed but never started. */
    removeDrafts(): void
  }
  /** Items are matched by the service's own ID, so records outlive a removed account. */
  records: {
    find(destRoot: string, service: ServiceId, itemKey: string): CopyRecord[]
    any(destRoot: string): boolean
    save(destRoot: string, record: CopyRecord): void
  }
  /** Runs the changes as one unit. Nested calls join the outer one. */
  together(change: () => void): void
  close(): void
}

const SCHEMA = `
  CREATE TABLE accounts (id TEXT PRIMARY KEY, json TEXT NOT NULL);
  CREATE TABLE transfers (seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, state TEXT NOT NULL, json TEXT NOT NULL);
  CREATE TABLE items (
    transfer TEXT NOT NULL, seq INTEGER NOT NULL, id TEXT NOT NULL, state TEXT NOT NULL, json TEXT NOT NULL,
    PRIMARY KEY (transfer, id)) WITHOUT ROWID;
  CREATE INDEX items_order ON items (transfer, seq);
  CREATE INDEX items_state ON items (transfer, state, seq);
  CREATE TABLE records (seq INTEGER PRIMARY KEY, dest TEXT NOT NULL, service TEXT NOT NULL, item TEXT NOT NULL, json TEXT NOT NULL);
  CREATE INDEX records_find ON records (dest, service, item);
  PRAGMA user_version = 1;`

const destKey = (root: string): string => {
  const full = resolve(root)
  return process.platform === 'linux' ? full : full.toLowerCase()
}
const parse = <T>(row: unknown): T => JSON.parse((row as { json: string }).json) as T

export function openStore(file: string): Store {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (version > 1) { db.close(); throw new Error('This history was saved by a newer version of the app') }

  let depth = 0
  function together(change: () => void): void {
    if (depth > 0) return change()
    db.exec('BEGIN IMMEDIATE')
    depth++
    try { change(); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e } finally { depth-- }
  }
  if (version === 0) together(() => db.exec(SCHEMA))

  const q = {
    accounts: db.prepare('SELECT json FROM accounts ORDER BY rowid'),
    saveAccount: db.prepare('INSERT INTO accounts VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json'),
    removeAccount: db.prepare('DELETE FROM accounts WHERE id = ?'),
    addTransfer: db.prepare('INSERT INTO transfers (id, state, json) VALUES (?, ?, ?)'),
    transfer: db.prepare('SELECT json FROM transfers WHERE id = ?'),
    transfers: db.prepare('SELECT json FROM transfers ORDER BY seq DESC'),
    saveTransfer: db.prepare('UPDATE transfers SET state = ?, json = ? WHERE id = ?'),
    addItem: db.prepare('INSERT INTO items VALUES (?, ?, ?, ?, ?)'),
    saveItem: db.prepare('UPDATE items SET state = ?, json = ? WHERE transfer = ? AND id = ?'),
    items: db.prepare('SELECT json FROM items WHERE transfer = ? ORDER BY seq LIMIT ? OFFSET ?'),
    itemsIn: db.prepare('SELECT json FROM items WHERE transfer = ? AND state = ? ORDER BY seq LIMIT ? OFFSET ?'),
    counts: db.prepare('SELECT state, COUNT(*) AS n FROM items WHERE transfer = ? GROUP BY state'),
    dropDraftItems: db.prepare("DELETE FROM items WHERE transfer IN (SELECT id FROM transfers WHERE state = 'planned')"),
    dropDrafts: db.prepare("DELETE FROM transfers WHERE state = 'planned'"),
    pending: db.prepare("SELECT seq, json FROM items WHERE transfer = ? AND state = 'pending' AND seq > ? ORDER BY seq LIMIT 200"),
    records: db.prepare('SELECT json FROM records WHERE dest = ? AND service = ? AND item = ? ORDER BY seq DESC'),
    anyRecord: db.prepare('SELECT 1 FROM records WHERE dest = ? LIMIT 1'),
    addRecord: db.prepare('INSERT INTO records (dest, service, item, json) VALUES (?, ?, ?, ?)')
  }

  const store: Store = {
    accounts: {
      list: () => q.accounts.all().map((r) => parse<Account>(r)),
      save: (a) => { q.saveAccount.run(a.id, JSON.stringify(a)) },
      remove: (id) => { q.removeAccount.run(id) }
    },
    transfers: {
      create(transfer, items) {
        together(() => {
          q.addTransfer.run(transfer.id, transfer.state, JSON.stringify(transfer))
          items.forEach((item, seq) => q.addItem.run(transfer.id, seq, item.id, item.state, JSON.stringify(item)))
        })
      },
      get(id) {
        const row = q.transfer.get(id)
        if (!row) throw new Error('That transfer no longer exists')
        return parse<Transfer>(row)
      },
      list: () => q.transfers.all().map((r) => parse<Transfer>(r)),
      setState(id, state, pauseReason) {
        q.saveTransfer.run(state, JSON.stringify({ ...store.transfers.get(id), state, pauseReason }), id)
      },
      saveItem: (id, item) => { q.saveItem.run(item.state, JSON.stringify(item), id, item.id) },
      items: (id, { offset, limit, state }) =>
        (state ? q.itemsIn.all(id, state, limit, offset) : q.items.all(id, limit, offset)).map((r) => parse<PlannedItem>(r)),
      counts(id) {
        const counts: Record<ItemState, number> = { pending: 0, copying: 0, copied: 0, skipped: 0, unsupported: 0, failed: 0 }
        for (const row of q.counts.all(id) as { state: ItemState; n: number }[]) counts[row.state] = row.n
        return counts
      },
      removeDrafts() { together(() => { q.dropDraftItems.run(); q.dropDrafts.run() }) },
      *pending(id) {
        for (let after = -1; ;) {
          const rows = q.pending.all(id, after) as { seq: number; json: string }[]
          if (rows.length === 0) return
          for (const row of rows) { after = row.seq; yield parse<PlannedItem>(row) }
        }
      }
    },
    records: {
      find: (dest, service, key) => q.records.all(destKey(dest), service, key).map((r) => parse<CopyRecord>(r)),
      any: (dest) => q.anyRecord.get(destKey(dest)) !== undefined,
      save: (dest, record) => { q.addRecord.run(destKey(dest), record.service, record.itemKey, JSON.stringify(record)) }
    },
    together,
    close: () => db.close()
  }

  // Anything still marked as running was cut off by a crash or a forced quit.
  together(() => {
    for (const row of db.prepare("SELECT transfer, json FROM items WHERE state = 'copying'").all() as { transfer: string; json: string }[]) {
      store.transfers.saveItem(row.transfer, { ...parse<PlannedItem>(row), state: 'pending' })
    }
    for (const t of store.transfers.list()) if (t.state === 'running') store.transfers.setState(t.id, 'paused', null)
  })
  return store
}
