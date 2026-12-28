import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, test } from 'vitest'
import { createProviders } from '../../../src/main/providers'
import type { SourceEntry } from '../../../src/shared/types'
import { fakeClient } from '../../helpers/fake-client'
import { entry } from '../../helpers/items'

const registration = { googleId: 'gid', googleSecret: 'gsecret', dropboxKey: 'dkey', dropboxSecret: 'dsecret' }
const { drive, dropbox, hidrive } = createProviders(registration)
const fixture = (name: string): unknown[] =>
  JSON.parse(readFileSync(join('tests/fixtures', `${name}/provisional-list.json`), 'utf8')) as unknown[]
const dir = resolve('downloads')
const target = join(dir, 'c.part')
const both = { office: true, pdf: true }
const by = (list: SourceEntry[], name: string): SourceEntry[] => list.filter((e) => e.name === name)

const driveFolder = entry({ kind: 'folder', key: 'top', location: { fs: 'acct,show_all_gdocs=true,root_folder_id=top:', remote: '', id: 'top' } })
const listDrive = () => drive.list(fakeClient(() => ({ list: fixture('drive') })), driveFolder)

test('Drive starts with My Drive, Shared with me, and each shared drive', async () => {
  const client = fakeClient(() => ({ result: [{ id: 'sd1', name: 'Community' }] }))
  const roots = await drive.roots(client, 'acct')
  expect(roots.map((r) => r.name)).toEqual(['My Drive', 'Shared with me', 'Community'])
  expect(roots.every((r) => r.kind === 'folder')).toBe(true)
  expect(roots[2]?.location.fs).toBe('acct,show_all_gdocs=true,team_drive=sd1,root_folder_id=sd1:')
})

test('Drive works when the account has no shared drives', async () => {
  const roots = await drive.roots(fakeClient(() => ({ result: null })), 'acct')
  expect(roots.map((r) => r.name)).toEqual(['My Drive', 'Shared with me'])
})

test('Drive keeps every item that shares a name', async () => {
  const list = await listDrive()
  expect(by(list, 'Twin.txt').map((e) => e.key)).toEqual(['twinA', 'twinB'])
  expect(by(list, 'Twin folder').map((e) => e.location.fs)).toEqual([
    'acct,show_all_gdocs=true,root_folder_id=dirA:', 'acct,show_all_gdocs=true,root_folder_id=dirB:'])
})

test('Drive stays inside a shared drive while browsing it', async () => {
  const folder = entry({ kind: 'folder', location: { fs: 'acct,show_all_gdocs=true,team_drive=sd1,root_folder_id=sd1:', remote: '', id: 'sd1' } })
  const list = await drive.list(fakeClient(() => ({ list: fixture('drive') })), folder)
  expect(by(list, 'Twin folder')[0]?.location.fs).toBe('acct,show_all_gdocs=true,team_drive=sd1,root_folder_id=dirA:')
})

test('Drive opens a shared folder by its own ID', async () => {
  const shared = entry({ kind: 'folder', location: { fs: 'acct,show_all_gdocs=true,shared_with_me=true:', remote: '', id: null } })
  const list = await drive.list(fakeClient(() => ({ list: fixture('drive') })), shared)
  expect(by(list, 'Twin folder')[0]?.location.fs).toBe('acct,show_all_gdocs=true,root_folder_id=dirA:')
})

test('Drive shortcuts point to their targets', async () => {
  const list = await listDrive()
  expect(by(list, 'Linked.pdf')[0]).toMatchObject({ kind: 'file', key: 'target1\tshort2', size: 9 })
  expect(by(list, 'Linked folder')[0]?.location.id).toBe('dirC')
})

test('Drive recognizes Google files and the ones it cannot export', async () => {
  const list = await listDrive()
  expect(by(list, 'Small Doc')[0]).toMatchObject({ kind: 'googleDoc', size: null, webUrl: 'https://drive.google.com/open?id=doc1' })
  expect(by(list, 'Survey')[0]).toMatchObject({ kind: 'unsupported', webUrl: 'https://drive.google.com/open?id=form1' })
  expect(by(list, 'Gone')[0]?.kind).toBe('unsupported')
})

test('chooses the right formats', async () => {
  const list = await listDrive()
  const formats = (name: string, wanted = both) => drive.outputs(by(list, name)[0]!, wanted)
  expect(formats('Small Doc')).toEqual(['docx', 'pdf'])
  expect(formats('Numbers')).toEqual(['xlsx', 'pdf'])
  expect(formats('Talk')).toEqual(['pptx', 'pdf'])
  expect(formats('Sketch')).toEqual(['svg', 'pdf'])
  expect(formats('Small Doc', { office: true, pdf: false })).toEqual(['docx'])
  expect(formats('Small Doc', { office: false, pdf: true })).toEqual(['pdf'])
  expect(formats('Twin.txt')).toEqual(['original'])
  expect(formats('Survey')).toEqual([])
})

test('Drive fetches by ID, in the format asked for', async () => {
  const doc = by(await listDrive(), 'Small Doc')[0]!
  expect(drive.fetchCall(doc, 'docx', target)).toEqual({
    method: 'backend/command',
    params: { command: 'copyid', fs: 'acct,export_formats=docx:', arg: ['doc1', `:local,encoding=None:${target}`] }
  })
  const twin = by(await listDrive(), 'Twin.txt')[1]!
  expect(drive.fetchCall(twin, 'original', target).params).toMatchObject({ fs: 'acct:', arg: ['twinB', `:local,encoding=None:${target}`] })
})

test('Dropbox lists team folders and the member folder from the top', async () => {
  const client = fakeClient(() => ({ list: [] }))
  await dropbox.roots(client, 'acct')
  expect(client.calls[0]?.params).toMatchObject({ fs: 'acct:/', remote: '' })
})

test('Dropbox reads files, folders, and Paper', async () => {
  const folder = entry({ kind: 'folder', location: { fs: 'acct:/', remote: 'Marketing', id: null } })
  const list = await dropbox.list(fakeClient(() => ({ list: fixture('dropbox') })), folder)
  expect(list.map((e) => [e.name, e.kind])).toEqual([['Team Files', 'folder'], ['logo.png', 'file'], ['Notes', 'paper']])
  expect(list[1]).toMatchObject({ key: 'id:logo', size: 1234, hashes: { dropbox: 'ddd' } })
  expect(dropbox.outputs(list[2]!, both)).toEqual(['html'])
  expect(dropbox.fetchCall(list[1]!, 'original', target)).toEqual({
    method: 'operations/copyfile',
    params: { srcFs: 'acct:/', srcRemote: 'Marketing/logo.png', dstFs: `:local,encoding=None:${dir}`, dstRemote: 'c.part' }
  })
})

test('HiDrive items are known by account and path', async () => {
  const folder = entry({ kind: 'folder', location: { fs: 'acct:', remote: 'EasyTransfer Test', id: null } })
  const list = await hidrive!.list(fakeClient(() => ({ list: fixture('hidrive') })), folder)
  expect(list[1]).toMatchObject({ key: 'acct:EasyTransfer Test/a b.txt', hashes: { hidrive: 'eee' }, size: 4 })
  expect(list[0]?.kind).toBe('folder')
})

test('asks for read-only access where the service allows it', () => {
  expect(drive.connectParams()).toEqual({ type: 'drive', parameters: { client_id: 'gid', client_secret: 'gsecret', scope: 'drive.readonly' } })
  expect(hidrive!.connectParams()).toEqual({ type: 'hidrive', parameters: { scope_access: 'ro' } })
  expect(dropbox.connectParams()).toEqual({ type: 'dropbox', parameters: { client_id: 'dkey', client_secret: 'dsecret' } })
})

test('says when a service has no registration', () => {
  const empty = createProviders({ googleId: '', googleSecret: '', dropboxKey: '', dropboxSecret: '' })
  expect([empty.drive.registered, empty.dropbox.registered, empty.hidrive?.registered]).toEqual([false, false, true])
})
