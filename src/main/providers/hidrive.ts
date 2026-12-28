import { z } from 'zod'
import type { SourceEntry } from '../../shared/types'
import { askService, copyFile, listFolder, type Listed, type Provider } from './types'

/** Several people can share one contract, so the user name is part of it. */
const person = z.object({ account: z.string().min(1), alias: z.string().min(1) })

const toEntry = (item: Listed, fs: string): SourceEntry => ({
  key: `${fs}${item.Path}`, name: item.Name, kind: item.IsDir ? 'folder' : 'file',
  location: { fs, remote: item.Path, id: null },
  size: item.IsDir || item.Size < 0 ? null : item.Size, modified: item.ModTime,
  hashes: item.Hashes ?? {}, mimeType: item.MimeType, webUrl: null
})

export function createHidrive(): Provider {
  return {
    service: 'hidrive', displayName: 'IONOS HiDrive', hashType: 'hidrive', registered: true,
    connectParams: () => ({ type: 'hidrive', parameters: { scope_access: 'ro' } }),
    async whoIs(client, id, signal) {
      const { account, alias } = await askService(client, id, { url: 'https://api.hidrive.strato.com/2.1/user/me?fields=account,alias' }, person, signal)
      return `${account}/${alias}`
    },
    async roots(client, id) {
      return (await listFolder(client, `${id}:`, '', 'hidrive')).map((i) => toEntry(i, `${id}:`))
    },
    async list(client, { location: { fs, remote } }, signal) {
      return (await listFolder(client, fs, remote, 'hidrive', signal)).map((i) => toEntry(i, fs))
    },
    outputs: (entry) => (entry.kind === 'file' ? ['original'] : []),
    fetchCall: (entry, _format, destFile) => copyFile(entry.location.fs, entry.location.remote, destFile)
  }
}
