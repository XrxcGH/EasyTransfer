# EasyTransfer First Release Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Windows and Mac app that copies chosen files and folders from Google Drive, Dropbox, and HiDrive to a computer, with safe repeat copies and a full report.

**Architecture:** An Electron app whose main process runs a bundled rclone as a private local service. The app plans every item itself, asks rclone to fetch each one to a temporary name, checks it, then moves it into place without overwriting. A local SQLite database holds plans, results, and the record of past copies.

**Tech Stack:** Electron 45, electron-vite 6, React 19, TypeScript 7, Zod 4, Vitest 5, Playwright 1.66, electron-builder 26, rclone 1.76.1, and Node's built-in `node:sqlite`. If two of these majors turn out to be incompatible, use the newest compatible pair and note it in the README.

**Spec:** [2026-12-27-easytransfer-design.md](../specs/2026-12-27-easytransfer-design.md)

**Scope:** Build-order steps 1 and 2 of the spec. Cloud to cloud, including native Drive-to-Drive copies, gets its own plan afterward because it depends on Task 1's results. This release shows only "This computer" as a destination.

## Global Constraints

- Never change, rename, or delete anything at the source. Never overwrite a different file at the destination.
- Every selected item ends as copied, skipped, unsupported, or failed, with a reason. Nothing is missed silently.
- The product name appears only in `src/shared/app-info.ts` and the packaging config.
- User-facing text never contains rclone terms or raw errors. Raw errors go under "Details".
- Only `src/main/engine/` and `src/main/providers/` may refer to rclone.
- rclone listens on `127.0.0.1` only, on a random free port, with a random username and password for each launch.
- No telemetry. Tokens and passwords never appear in logs, reports, or test fixtures.
- Google accounts connect with `drive.readonly`, HiDrive with `ro`. Dropbox has no read-only option in rclone.
- Never use rclone's shared Google registration.
- Automated tests never use real accounts.
- Git: commit steps apply only if the owner has approved a local repository. Otherwise treat "Commit" as "all tests pass". Never push without separate approval.

## Facts already tested (rclone 1.75.0, Windows)

- `operations/copyfile` with `_config: {"Immutable": true}` **still overwrote** an existing file. `IgnoreExisting` prevented it, but the app must not rely on either. See Task 9.
- `RCLONE_CONFIG_PASS` alone leaves a new settings file **in plain text**. Running `rclone config encryption set --config <file>` with the password written twice to standard input encrypts it. Later changes made through the service stay encrypted.
- `operations/hashsumfile` computes `md5`, `dropbox`, and `hidrive` checksums for local files.
- `operations/copyfile` accepts a different destination name, plus `_async` and `_group`. `core/stats` with that group reports the bytes copied.
- Requests without the password get HTTP 401. `core/quit` takes about 2 seconds to exit.
- Node's `fs.link` onto an existing name fails with `EEXIST`.

## Review Focus

1. The external drive is unplugged mid-copy: pause with "Destination not available", don't fail every remaining file. (Task 10)
2. Accented names stored in two Unicode forms, common on Macs: treat them as the same name. (Task 7)
3. A file is edited between scanning and copying: the next repeat copy must notice the edit. (Task 8)
4. The app is force-quit and reopened: the old rclone must be stopped before a new one starts, and only one app window may run. (Tasks 3 and 12)
5. A file name starting with `=`, `+`, `-`, or `@`: the CSV report must open in Excel as text, not as a formula. (Task 11)

## File Structure

```
scripts/fetch-rclone.mjs        download and verify the pinned rclone
scripts/risk/*.mjs              throwaway checks from Task 1
src/shared/{app-info,types,ipc}.ts
src/main/index.ts               window, single instance, startup, shutdown
src/main/engine/{process,client}.ts    run rclone, call it
src/main/providers/{types,drive,dropbox,hidrive,index}.ts
src/main/accounts.ts            connect, reconnect, remove
src/main/store.ts               SQLite: accounts, transfers, items, copy records
src/main/planner/{names,scan,plan}.ts
src/main/transfer/{place,verify,copy-item,errors,runner}.ts
src/main/report.ts              totals and CSV
src/main/ipc.ts, src/preload/index.ts
src/renderer/                   App and the Accounts, Choose, Review, Copy, Report, History screens
tests/                          mirrors src/, plus fixtures/ and e2e/
docs/guides/                    registration, sign-in, install, Mac test checklist
```

## Shared Types

Defined in `src/shared/types.ts` by Task 2 and used everywhere:

```ts
export type ServiceId = 'drive' | 'dropbox' | 'hidrive'
export type EntryKind = 'folder' | 'file' | 'googleDoc' | 'paper' | 'unsupported'
export type Format = 'original' | 'docx' | 'xlsx' | 'pptx' | 'svg' | 'pdf' | 'html'
export interface Location { fs: string; remote: string; id: string | null }
export interface SourceEntry {
  key: string            // service item ID; for HiDrive, account ID + path
  name: string; kind: EntryKind; location: Location
  size: number | null; modified: string        // ISO 8601
  hashes: Record<string, string>; mimeType: string; webUrl: string | null
}
export interface Account { id: string; service: ServiceId; label: string; status: 'ok' | 'needsSignIn' }
export interface GoogleFormats { office: boolean; pdf: boolean }
export type ItemState = 'pending' | 'copying' | 'copied' | 'skipped' | 'unsupported' | 'failed'
export type CheckResult = 'verified' | 'sizeMatched' | 'exported'
export interface PlannedOutput { format: Format; relPath: string; state: ItemState; check: CheckResult | null; error: string | null }
export interface PlannedItem {
  id: string; entry: SourceEntry; sourcePath: string; outputs: PlannedOutput[]
  state: ItemState; notes: string[]            // renamed, converted, why skipped
}
export type PauseReason = 'user' | 'signIn' | 'diskFull' | 'dailyLimit' | 'offline' | 'destinationMissing'
export type TransferState = 'planned' | 'running' | 'paused' | 'canceled' | 'finished'
export interface Transfer {
  id: string; accountId: string; selection: SourceEntry[]; destRoot: string; formats: GoogleFormats
  state: TransferState; pauseReason: PauseReason | null; createdAt: string
}
```

`PlanSummary` (Task 8), `Progress` (Task 10), and `ReportSummary` (Task 11) also live in this file, because the screens use them.

An item is `copied` only when every output is copied. If one of two exports fails, the item is `failed`, the good output is kept, and the note names the missing format.

---

### Task 1: App registrations and risk checks

**Files:** Create `docs/guides/app-registration.md`, `docs/guides/risk-results.md`, `scripts/risk/{hidrive,dropbox-team,drive-export,drive-duplicates,drive-native-copy}.mjs`, `.env.example`, `.gitignore`

**Interfaces:** Produces anonymized rclone replies in `tests/fixtures/{drive,dropbox,hidrive}/`, used by Task 5. Produces the HiDrive decision: `api`, `webdav`, or `excluded`.

- [ ] **Step 1: Write the registration guide.** Google: create a project, enable the Drive API, set the audience to External and "In production", and create a **Desktop app** client. Dropbox: scoped access, Full Dropbox, redirect `http://localhost:53682/`, and the permissions rclone's Dropbox page lists: `account_info.read`, `files.metadata.write`, `files.content.write`, `files.content.read`, `sharing.write`. rclone asks for write access even though this release only reads, so the sign-in guide must say so. Check the exact screens against current Google and Dropbox pages.
- [ ] **Step 2: Create `.env.example` and `.gitignore`.** Variables: `EASYTRANSFER_GOOGLE_CLIENT_ID`, `EASYTRANSFER_GOOGLE_CLIENT_SECRET`, `EASYTRANSFER_DROPBOX_APP_KEY`, `EASYTRANSFER_DROPBOX_APP_SECRET`. Ignore `.env.local`, `node_modules`, `out`, `dist`, `resources/rclone`, `scripts/risk/.work`.
- [ ] **Step 3: OWNER ACTION.** The owner creates the registrations, fills in `.env.local`, prepares test accounts, and signs in when each script opens the browser. Tasks 2 to 4 and 7 can go ahead meanwhile.
- [ ] **Step 4: Write the scripts.** Each uses a separate encrypted rclone settings file in `scripts/risk/.work`, writes only there, prints `PASS` or `FAIL` for each line below, and saves anonymized replies as fixtures.

| Script | Must answer |
|---|---|
| `hidrive` | Does an IONOS account sign in, list, and download with a matching `hidrive` checksum? If not, does WebDAV? |
| `dropbox-team` | Does `name:/` list both team folders and the member's own folder? Can a team file be downloaded? Is an admin blocked-app error recognizable? |
| `drive-export` | With `show_all_gdocs=true`, what do Docs, Sheets, Slides, Drawings, Forms, and Sites look like in `operations/list`? Does `backend/command` `copyid` with `export_formats=docx` and then `pdf` write to an exact local path? What error does a Doc over 10 MB give? |
| `drive-duplicates` | Does `operations/list` return both same-named files and both same-named folders, with IDs? Does a `root_folder_id` override list each folder separately? Are Shared with me, shared drives, and shortcuts listed? |
| `drive-native-copy` | Does server-side copy keep a Doc native, personal to Workspace and back? This one needs write access and a throwaway destination account. |

- [ ] **Step 5: Run each script** with `node scripts/risk/<name>.mjs`. Record results, and the date of the Google sign-in, in `risk-results.md`. Eight or more days later, rerun a listing to confirm the sign-in still works.
- [ ] **Step 6: Decide.** HiDrive fails both ways: exclude it from this release. Team folders don't list, or `copyid` can't write to an exact path: stop and revise Task 5 with the owner.
- [ ] **Step 7: Check fixtures for real names, emails, IDs, and tokens, then commit.**

### Task 2: App skeleton and bundled rclone

**Files:** Create `package.json`, `tsconfig.json`, `electron.vite.config.ts`, `vitest.config.ts`, `src/shared/{app-info,types}.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/{index.html,main.tsx,App.tsx}`, `scripts/fetch-rclone.mjs`, `README.md`. Test: `tests/scripts/fetch-rclone.test.ts`

**Interfaces:** Produces the shared types above, `APP_NAME = 'EasyTransfer'`, `rcloneAsset(platform: string, arch: string): string`, `verifySha256(file: string, expected: string): Promise<void>`, and scripts `dev`, `build`, `test`, `typecheck`, `lint`, `e2e`.

- [ ] **Step 1: Write failing tests.**

```ts
expect(rcloneAsset('win32', 'x64')).toBe('rclone-v1.76.1-windows-amd64.zip')
expect(rcloneAsset('darwin', 'arm64')).toBe('rclone-v1.76.1-osx-arm64.zip')
expect(rcloneAsset('darwin', 'x64')).toBe('rclone-v1.76.1-osx-amd64.zip')
await expect(verifySha256(fileContainingHello, '0'.repeat(64))).rejects.toThrow('checksum')
```

- [ ] **Step 2: Run `npm test`.** Expected: FAIL, functions missing.
- [ ] **Step 3: Scaffold and implement.** Download from `https://downloads.rclone.org/v1.76.1/`. Keep the expected checksums in the script, copied from that folder's `SHA256SUMS`. Extract to `resources/rclone/<platform>-<arch>/`. The window uses `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and a content policy that allows no remote content.
- [ ] **Step 4: Run `npm test`, `npm run typecheck`, `npm run lint`, and `npm run build`.** Expected: all pass. `npm run dev` opens a window titled EasyTransfer.
- [ ] **Step 5: Commit.**

### Task 3: Run and call rclone

**Files:** Create `src/main/engine/{process,client}.ts`. Test: `tests/main/engine/{process,client}.test.ts`

**Interfaces:**
- Consumes: the rclone binary from Task 2.
- Produces:

```ts
startEngine(opts: { binary: string; dataDir: string; secrets: SecretBox }): Promise<Engine>
interface SecretBox { encrypt(text: string): Buffer; decrypt(data: Buffer): string }
interface Engine { client: EngineClient; stop(): Promise<void>; onExit(cb: () => void): void }
interface EngineClient {
  call<T>(method: string, params: object, schema: ZodType<T>): Promise<T>
  startJob(method: string, params: object, group: string): Promise<number>
  waitJob(jobId: number, signal: AbortSignal): Promise<void>   // throws EngineError; stops the job on abort
  bytes(group: string): Promise<number>
}
class EngineError extends Error { status: number; raw: string }
```

- [ ] **Step 1: Write failing tests against the real binary and temporary folders.**
  - `encrypts the settings file before first use`: after `config/create` of an `alias` remote, the file contains `RCLONE_ENCRYPT_V0` and not `alias`.
  - `rejects calls without the password`: a plain request gets 401.
  - `copies with progress`: a 30 MB file copied by a job has the same SHA-256, and `bytes` returns 30000000.
  - `turns failures into EngineError`: copying a missing file gives status 404.
  - `stops a leftover engine`: start, abandon without `stop()`, start again. The first process has exited.
  - `leaves unrelated processes alone`: a stale `engine.json` pointing at another local server doesn't stop that server.
- [ ] **Step 2: Run `npm test -- engine`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Generate a random settings password on first run and store it through `SecretBox`. Encrypt an empty settings file by writing the password twice to `config encryption set`, then **refuse to continue** unless `RCLONE_ENCRYPT_V0` is present. Pass the password to rclone through its environment and the service login through `RCLONE_RC_USER` and `RCLONE_RC_PASS`, never as arguments. Save port and login, encrypted, in `engine.json`. At startup, send `core/quit` using that saved login, so only our own old engine can respond. `stop()` sends `core/quit`, waits 5 seconds, then ends that process.
- [ ] **Step 4: Run `npm test -- engine`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 4: Local database

**Files:** Create `src/main/store.ts`. Test: `tests/main/store.test.ts`

**Interfaces:** Produces:

```ts
interface CopyRecord { service: ServiceId; itemKey: string; sourcePath: string; modified: string
  hashes: Record<string, string>; outputs: { format: Format; relPath: string; size: number; mtimeMs: number }[] }
openStore(file: string): Store
interface Store {
  accounts: { list(): Account[]; save(a: Account): void; remove(id: string): void }
  transfers: { create(t: Transfer, items: PlannedItem[]): void; get(id: string): Transfer; list(): Transfer[]
    setState(id: string, s: TransferState, r: PauseReason | null): void; saveItem(id: string, i: PlannedItem): void
    items(id: string, page: { offset: number; limit: number; state?: ItemState }): PlannedItem[]
    counts(id: string): Record<ItemState, number>; pending(id: string): Iterable<PlannedItem> }
  records: { find(destRoot: string, service: ServiceId, itemKey: string): CopyRecord[]; save(destRoot: string, r: CopyRecord): void }
}
```

`records.find` returns newest first. Drive and Dropbox item IDs stay valid if an account is removed and added again, so records aren't tied to the account.

- [ ] **Step 1: Write failing tests.** `survives reopening` (create, save one item as copied, reopen, counts match); `running transfers reopen as paused` (`running` becomes `paused` with reason `null`, `copying` items become `pending`); `separates records by destination`; `handles 100,000 items` (create and count in under 10 seconds).
- [ ] **Step 2: Run `npm test -- store`.** Expected: FAIL.
- [ ] **Step 3: Implement** with `node:sqlite`, write-ahead logging, one transaction per `create`, and a `user_version` number for later upgrades.
- [ ] **Step 4: Run `npm test -- store`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: Services

**Files:** Create `src/main/providers/{types,drive,dropbox,hidrive,index}.ts`. Test: `tests/main/providers/{drive,dropbox,hidrive}.test.ts`

**Interfaces:**
- Consumes: `EngineClient`, Task 1 fixtures.
- Produces:

```ts
interface Provider {
  service: ServiceId; displayName: string; hashTypes: string[]
  connectParams(access: 'read'): { type: string; parameters: Record<string, string> }
  roots(c: EngineClient, accountId: string): Promise<SourceEntry[]>
  list(c: EngineClient, folder: SourceEntry): Promise<SourceEntry[]>
  fetchCall(entry: SourceEntry, format: Format, destFile: string): { method: string; params: object }
  outputs(entry: SourceEntry, formats: GoogleFormats): Format[]
}
providers: Partial<Record<ServiceId, Provider>>
```

- [ ] **Step 1: Write failing tests** using a fake `EngineClient` that replays fixtures.
  - Drive roots are `My Drive`, `Shared with me`, then one folder per shared drive.
  - Two same-named files and two same-named folders all appear, with different keys. Listing each folder returns only its own contents.
  - A Doc is `googleDoc`. A Form is `unsupported` with a `webUrl`.
  - `outputs`: Doc gives `['docx','pdf']`, Sheet `['xlsx','pdf']`, Slides `['pptx','pdf']`, Drawing `['svg','pdf']`, an ordinary file `['original']`. With PDF off, a Doc gives `['docx']`.
  - Drive `fetchCall` uses `backend/command` with `copyid` and the item ID. Dropbox and HiDrive use `operations/copyfile`.
  - Dropbox lists from `/` so team folders appear. A Paper file is `paper` with output `['html']`.
  - HiDrive parameters include `scope_access: 'ro'`. Drive includes `scope: 'drive.readonly'` and our own client ID.
- [ ] **Step 2: Run `npm test -- providers`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Open Drive folders by ID using rclone's `root_folder_id` override. List one folder at a time, never recursively. If Task 1 excluded HiDrive, leave it out of `providers`; if it chose WebDAV, use the `webdav` type with size-only checks.
- [ ] **Step 4: Run `npm test -- providers`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 6: Accounts

**Files:** Create `src/main/accounts.ts`, `docs/guides/sign-in.md`. Test: `tests/main/accounts.test.ts`

**Interfaces:**
- Consumes: `EngineClient`, `Store`, `providers`.
- Produces: `connect(service: ServiceId, label: string, signal: AbortSignal): Promise<Account>`, `reconnect(id: string, signal: AbortSignal): Promise<Account>`, `remove(id: string): Promise<void>`, `markNeedsSignIn(id: string): void`

- [ ] **Step 1: Write failing tests** with a fake client: a successful connection is saved only after a test listing works; canceling or a 5-minute timeout calls `config/oauthstop` and leaves no half-made account; `reconnect` keeps the same ID; `remove` deletes the saved sign-in but keeps history; a missing registration gives "This copy of EasyTransfer isn't set up for Google Drive yet."; a blocked app gives text the user can send to their administrator.
- [ ] **Step 2: Run `npm test -- accounts`.** Expected: FAIL.
- [ ] **Step 3: Implement** with `config/create`, `config/update`, and `config/delete`, using the account ID as the remote name. rclone opens the system browser.
- [ ] **Step 4: Write the sign-in guide**, including what Google's "unverified app" screen looks like and why it appears.
- [ ] **Step 5: Run `npm test -- accounts`.** Expected: PASS. Then **commit**.

### Task 7: Safe names

**Files:** Create `src/main/planner/names.ts`. Test: `tests/main/planner/names.test.ts`

**Interfaces:** Produces:

```ts
type Platform = 'win32' | 'darwin'
safeName(name: string, platform: Platform): { name: string; changed: boolean }
nameKey(name: string): string                    // for collisions: NFC, then lower case
claimNames(base: string, extensions: string[], taken: Set<string>): string[]
```

- [ ] **Step 1: Write failing tests.**

```ts
expect(safeName('a:b?.txt', 'win32')).toEqual({ name: 'a：b？.txt', changed: true })
expect(safeName('CON.txt', 'win32').name).toBe('CON_.txt')
expect(safeName('notes. ', 'win32').name).toBe('notes')
expect(safeName('a/b', 'darwin').name).toBe('a／b')
expect(safeName('..', 'darwin').name).toBe('．．')
expect(safeName('plan.docx', 'win32').changed).toBe(false)
expect(nameKey('Cafe\u0301')).toBe(nameKey('caf\u00e9'))
const taken = new Set([nameKey('Plan.pdf')])
expect(claimNames('Plan', ['.docx', '.pdf'], taken)).toEqual(['Plan (2).docx', 'Plan (2).pdf'])
expect(claimNames('Budget', ['.xlsx'], new Set(['budget.xlsx', 'budget (2).xlsx']))).toEqual(['Budget (3).xlsx'])
```

  Also: a 300-character name is shortened to at most 255 UTF-8 bytes (Mac) or 255 UTF-16 units (Windows), including any number, and keeps its extension. No source name can escape its folder.
- [ ] **Step 2: Run `npm test -- names`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Replace forbidden characters with their full-width equivalents, control characters with `_`. `claimNames` adds the chosen names to `taken`; the whole group shares one number. Folders use the same function with extension `''`.
- [ ] **Step 4: Run `npm test -- names`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 8: Scan and plan

**Files:** Create `src/main/planner/{scan,plan}.ts`. Test: `tests/main/planner/{scan,plan}.test.ts`

**Interfaces:**
- Consumes: `Provider`, `Store.records`, Task 7 functions.
- Produces:

```ts
scan(provider: Provider, c: EngineClient, selection: SourceEntry[], signal: AbortSignal,
     onProgress: (found: number) => void): AsyncIterable<Scanned>
type Scanned = { entry: SourceEntry; sourcePath: string } | { sourcePath: string; error: string }
buildPlan(input: { scanned: AsyncIterable<Scanned>; service: ServiceId; destRoot: string; formats: GoogleFormats; platform: Platform;
     records: Store['records']; hashLocal(path: string, type: string): Promise<string> }): Promise<{ items: PlannedItem[]; summary: PlanSummary }>
interface PlanSummary { files: number; folders: number; knownBytes: number; unknownSizes: number; freeBytes: number
  toCopy: number; unchanged: number; converted: number; renamed: number; unsupported: number; unreadable: number; unrecordedFilesPresent: boolean }
defaultDestination(parent: string, accountLabel: string, date: Date): string    // "Pat Drive 2026-12-27"
```

- [ ] **Step 1: Write failing scan tests** with an in-memory provider: finds nested and empty folders; selecting a folder and a file inside it yields the file once; a shortcut loop stops and is reported; one unreadable folder becomes an error entry while the rest continue.
- [ ] **Step 2: Write failing plan tests,** one for each row of the spec's "Repeat copies" table:

| Test | Expected |
|---|---|
| unchanged, copy present | `skipped`, note "Already copied" |
| modified date changed | `pending`, `Plan (2).docx` |
| new item | `pending` |
| copy missing | `pending`, original name |
| copy changed (size or modified time) | `pending`, numbered |
| source deleted | no item, local file untouched |
| source renamed or moved | `pending` at the new path |
| unrecorded file, checksum matches | `skipped`, and a record is saved |
| unrecorded file, checksum differs | `pending`, numbered |

  Also: an entry that couldn't be read becomes a `failed` item with its reason; an edited Doc gives `Plan (2).docx` and `Plan (2).pdf`; turning on PDF later adds only the missing PDF; duplicate Drive folders become `Photos` and `Photos (2)` with separate contents, and keep those names on a repeat; `edit during copy is caught next time` (a record saved with the scan's date doesn't match the newer source date).
- [ ] **Step 3: Run `npm test -- planner`.** Expected: FAIL.
- [ ] **Step 4: Implement.** Sort each folder by name, then item key, so numbering is stable. Folders get records too. Records always store the modified date seen **during the scan**.
- [ ] **Step 5: Run `npm test -- planner`.** Expected: PASS.
- [ ] **Step 6: Commit.**

### Task 9: Copy one item safely

**Files:** Create `src/main/transfer/{place,verify,copy-item}.ts`. Test: `tests/main/transfer/{place,verify,copy-item}.test.ts`

**Interfaces:**
- Consumes: `EngineClient`, `Provider.fetchCall`, `PlannedItem`.
- Produces:

```ts
place(tempFile: string, finalFile: string): Promise<'placed' | 'nameTaken'>
verify(c: EngineClient, file: string, entry: SourceEntry, format: Format): Promise<CheckResult>   // throws CheckFailed
copyItem(ctx: { client: EngineClient; provider: Provider; destRoot: string; signal: AbortSignal
  save(i: PlannedItem): void; record(r: CopyRecord): void }, item: PlannedItem): Promise<PlannedItem>
```

- [ ] **Step 1: Write failing tests.**
  - `never overwrites`: with a different file at the final path, `place` returns `nameTaken` and that file's bytes are unchanged. Repeat with `fs.link` forced to fail with `ENOTSUP`, as on exFAT drives.
  - `renumbers when a name is taken after planning`: `copyItem` finishes as `Plan (2).docx`.
  - `verify`: matching checksum gives `verified`; a wrong one throws; no source checksum and equal size gives `sizeMatched`; a real `.docx` and PDF give `exported`; an empty file, a truncated zip, and an HTML error page named `.pdf` all throw.
  - `keeps the good export`: PDF fails, the `.docx` stays, the item is `failed` and names PDF.
  - `leaves no partial files`: after an abort, no `.easytransfer-*` files remain and the final name doesn't exist.
  - `keeps the modified date`: the final file's time is within 2 seconds of the source.
  - `copies a 0-byte ordinary file`.
- [ ] **Step 2: Run `npm test -- transfer`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Fetch to `.easytransfer-<itemId>-<format>.part` in the final folder, check it, set its date, place it, then save the item and record together. `place` uses `fs.link` then removes the temporary name. If links aren't supported, create the final file with the exclusive `wx` flag, copy into it, and remove it on failure. An Office file is valid if it opens as a zip containing `[Content_Types].xml`. A PDF must start with `%PDF-` and have `%%EOF` in its last 1024 bytes.
- [ ] **Step 4: Run `npm test -- transfer`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 10: Run, pause, and resume transfers

**Files:** Create `src/main/transfer/{errors,runner}.ts`. Test: `tests/main/transfer/{errors,runner}.test.ts`

**Interfaces:**
- Consumes: `copyItem`, `Store`, `Engine`.
- Produces:

```ts
classify(e: unknown): { kind: 'retry' | 'item' } | { kind: 'pause'; reason: PauseReason }
friendlyMessage(e: unknown): string
class TransferRunner {
  start(id: string): Promise<void>; pause(): Promise<void>; resume(id: string): Promise<void>
  cancel(): Promise<void>; retryFailed(id: string): Promise<void>
  on(event: 'progress', cb: (p: Progress) => void): () => void
}
interface Progress { transferId: string; state: TransferState; pauseReason: PauseReason | null; counts: Record<ItemState, number>
  bytesDone: number; bytesKnown: number; bytesPerSecond: number; current: string[] }
```

- [ ] **Step 1: Write failing tests** with a fake `copyItem` and fake timers.
  - Rate limits and dropped connections retry after 1, 2, 4, 8, and 16 seconds. If the network is still down, pause as `offline` and resume by itself when it returns.
  - An expired sign-in pauses as `signIn` and marks the account. A full disk pauses as `diskFull`, Google's daily limit as `dailyLimit`.
  - `unplugged drive`: when the destination root disappears, pause as `destinationMissing`. No item becomes `failed`, and the folder isn't recreated elsewhere.
  - One bad file fails, and the other 99 finish.
  - Pause, reopen the store, resume: finished items aren't copied again.
  - Cancel keeps finished files. Starting a second transfer is refused.
  - If rclone stops unexpectedly, restart it once and continue. If it stops again within a minute, pause with an explanation.
  - Empty folders are created.
- [ ] **Step 2: Run `npm test -- transfer`.** Expected: FAIL.
- [ ] **Step 3: Implement** with 4 items at a time, progress at most 4 times a second, and `powerSaveBlocker` active only while running. Use Task 1's real error text in `classify` tests.
- [ ] **Step 4: Run `npm test -- transfer`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 11: Reports

**Files:** Create `src/main/report.ts`. Test: `tests/main/report.test.ts`

**Interfaces:** Produces `summary(store: Store, id: string): ReportSummary` and `exportCsv(store: Store, id: string, file: string): Promise<void>`, with `interface ReportSummary { counts: Record<ItemState, number>; converted: number; renamed: number; bytes: number; checks: Record<CheckResult, number> }`.

- [ ] **Step 1: Write failing tests.** Counts add up to the number of planned items. CSV columns are `Source path, Saved as, Result, Check, Reason, Link`, one row per output. Commas, quotes, line breaks, and accents survive. `=1+1.txt` and `@x.txt` are written with a leading apostrophe. No token-like text appears.
- [ ] **Step 2: Run `npm test -- report`.** Expected: FAIL.
- [ ] **Step 3: Implement**, writing UTF-8 with a byte-order mark so Excel shows accents, and reading items a page at a time.
- [ ] **Step 4: Run `npm test -- report`.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 12: Accounts and Choose screens

**Files:** Create `src/shared/ipc.ts`, `src/main/ipc.ts`, `src/renderer/screens/{Accounts,Choose}.tsx`, `src/renderer/components/FileTree.tsx`, `src/renderer/styles.css`. Modify `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/App.tsx`. Test: `tests/main/ipc.test.ts`, `tests/renderer/{Accounts,Choose}.test.tsx`

**Interfaces:**
- Consumes: Tasks 3 to 11.
- Produces `window.api: Api`:

```ts
interface Api {
  accounts: { list(): Promise<Account[]>; connect(s: ServiceId, label: string): Promise<Account>; cancelConnect(): Promise<void>
    reconnect(id: string): Promise<Account>; remove(id: string): Promise<void> }
  browse: { roots(accountId: string): Promise<SourceEntry[]>; list(accountId: string, folder: SourceEntry): Promise<SourceEntry[]>
    size(accountId: string, folder: SourceEntry): Promise<number | null> }
  plan: { chooseFolder(): Promise<string | null>; create(r: { accountId: string; selection: SourceEntry[]; destRoot: string; formats: GoogleFormats }): Promise<{ transferId: string; summary: PlanSummary }>; cancel(): Promise<void> }
  transfers: { start(id: string): Promise<void>; pause(): Promise<void>; resume(id: string): Promise<void>; cancel(): Promise<void>
    retryFailed(id: string): Promise<void>; list(): Promise<Transfer[]>; report(id: string): Promise<ReportSummary>
    items(id: string, offset: number, state?: ItemState): Promise<PlannedItem[]>; exportCsv(id: string): Promise<void>
    copyAgain(id: string): Promise<{ transferId: string; summary: PlanSummary }>; onProgress(cb: (p: Progress) => void): () => void }
  openLink(url: string): Promise<void>
}
```

- [ ] **Step 1: Write failing tests.** Messages with the wrong shape or from another page are refused. `openLink` allows only `https` links to Google, Dropbox, and HiDrive. Errors sent to the screen contain friendly text only. Ticking a folder ticks what's inside, and unticking one child shows the partly ticked state. A folder's children load only when opened. Sizes appear later without blocking. Office and PDF can't both be off. The tree works with arrow keys and Space.
- [ ] **Step 2: Run `npm test -- ipc renderer`.** Expected: FAIL.
- [ ] **Step 3: Implement** to match the spec's screen sketch. Load the frontend-design skill first. Use Electron's `safeStorage` for `SecretBox`, and refuse to save sign-ins if it isn't available. Use the single-instance lock, so a second launch focuses the first window. Closing during a transfer asks whether to pause and quit.
- [ ] **Step 4: Run the tests, `npm run typecheck`, and `npm run lint`.** Expected: PASS.
- [ ] **Step 5: Connect one real account for each service, browse it, and commit.**

### Task 13: Review, Copy, Report, and History screens

**Files:** Create `src/renderer/screens/{Review,Copy,Report,History}.tsx`. Modify `src/renderer/App.tsx`. Test: `tests/renderer/{Review,Copy,Report,History}.test.tsx`

**Interfaces:** Consumes `window.api` from Task 12.

- [ ] **Step 1: Write failing tests.**
  - Review shows counts, known size marked "estimate" when Google files are included, free space, and lists of converted, renamed, and unsupported items. It says that sharing, comments, and version history aren't copied. It warns if the known size exceeds free space, or if the folder holds files the app has no record of. Start is disabled when there's nothing to copy.
  - Copy shows progress and one plain sentence with one action for each `PauseReason`.
  - Report shows "Finished" only when nothing failed or was unsupported. Otherwise it shows "Finished with N items to check". It offers Retry failed, Export CSV, and Open folder.
  - History lists past transfers. "Copy again" goes to Review with the same selection and folder.
- [ ] **Step 2: Run `npm test -- renderer`.** Expected: FAIL.
- [ ] **Step 3: Implement.** Long lists load a page at a time. Progress is announced to screen readers at most every 10 seconds.
- [ ] **Step 4: Run the tests, typecheck, and lint.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 14: Whole-app tests

**Files:** Create `tests/e2e/{copy,interrupt,repeat}.spec.ts`, `tests/e2e/local-provider.ts`, `docs/guides/real-account-tests.md`

**Interfaces:** Consumes the full app. A local-folder test service is enabled by `EASYTRANSFER_TEST_SOURCE` and only in unpackaged builds.

- [ ] **Step 1: Write the tests** with Playwright: a tree with nested and empty folders, duplicates, awkward names, and an unsupported item arrives as planned, and the report accounts for all of it; force-quitting the app mid-copy, reopening, and resuming doesn't recopy finished files; editing one file and choosing "Copy again" adds only `name (2)`; a source snapshot (names, sizes, dates, checksums) is identical before and after.
- [ ] **Step 2: Run `npm run e2e`.** Expected: PASS. Fix any failure in the task that owns the code, adding a unit test there.
- [ ] **Step 3: Write and run the real-account checklist** on Windows. For each service: the test folder, a 10 GB copy with the network cut and a force-quit, then a repeat after two edits. Run one copy of at least 100 GB and log memory use every minute. Memory in the last hour shouldn't be more than 20% above the first hour.
- [ ] **Step 4: Record results in the guide and commit.**

### Task 15: Installers and Mac test

**Files:** Create `electron-builder.yml`, `.github/workflows/build.yml`, `docs/guides/{install,mac-test-checklist}.md`

**Interfaces:** Consumes the full app and `scripts/fetch-rclone.mjs`.

- [ ] **Step 1: Configure packaging:** a Windows x64 installer and Mac disk images for Apple silicon and Intel, each containing only its own rclone, plus rclone's license. Mac builds are ad-hoc signed until paid signing is approved.
- [ ] **Step 2: Build and install on Windows.** Expected: the installed app completes a copy, rclone is absent from Task Manager after quitting, and the test service isn't available.
- [ ] **Step 3: OWNER APPROVAL.** Creating a private GitHub repository, pushing the code, and storing the registration details as GitHub secrets all need a clear yes first.
- [ ] **Step 4: Run the workflow:** tests on Windows and Mac, then installers for both. Expected: all jobs pass.
- [ ] **Step 5: Write the install guide and Mac checklist.** Cover opening an unsigned app, the Keychain prompt, all three services, accented names, sleeping and resuming, unplugging a drive, and Task 14's real-account tests.
- [ ] **Step 6: The teammate runs the Mac checklist.** Someone who hasn't seen the app then completes a copy unaided. Record the results and fix what fails.
- [ ] **Step 7: Commit.** The first release is done when every item under the spec's "Done means" for the first release has a recorded pass on both systems.

---

## Afterward

Write a separate plan for cloud to cloud using Task 1's native-copy results. It adds write access for destination accounts, cloud destinations, native Google copies, the "Check again" sharing step, and Full check.
