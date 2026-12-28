import { z } from 'zod'
import type { SourceEntry } from '../../shared/types'
import type { Registration } from '../registration'
import { askService, copyFile, listFolder, type Listed, type Provider } from './types'

const person = z.object({ account_id: z.string().min(1) })

function toEntry(item: Listed, fs: string): SourceEntry {
  // Paper documents can only be exported, so Dropbox gives no size for them.
  const paper = !item.IsDir && item.Size < 0
  return {
    key: item.ID ?? `${fs}${item.Path.toLowerCase()}`,
    name: paper ? item.Name.replace(/\.html$/, '') : item.Name,
    kind: item.IsDir ? 'folder' : paper ? 'paper' : 'file',
    location: { fs, remote: item.Path, id: item.ID ?? null },
    size: item.IsDir || paper ? null : item.Size, modified: item.ModTime, hashes: item.Hashes ?? {}, mimeType: item.MimeType,
    webUrl: `https://www.dropbox.com/home/${item.Path.split('/').map(encodeURIComponent).join('/')}`
  }
}

export function createDropbox(registration: Registration): Provider {
  const list: Provider['list'] = async (client, { location: { fs, remote } }, signal) =>
    (await listFolder(client, fs, remote, 'dropbox', signal)).map((i) => toEntry(i, fs))
  return {
    service: 'dropbox', displayName: 'Dropbox', hashType: 'dropbox',
    registered: Boolean(registration.dropboxKey && registration.dropboxSecret),
    connectParams: () => ({
      type: 'dropbox', parameters: { client_id: registration.dropboxKey, client_secret: registration.dropboxSecret }
    }),
    whoIs: async (client, id, signal) =>
      (await askService(client, id, { method: 'POST', url: 'https://api.dropboxapi.com/2/users/get_current_account' }, person, signal)).account_id,
    // The leading slash shows team folders beside the member's own folder.
    async roots(client, id) {
      const fs = `${id}:/`
      return (await listFolder(client, fs, '', 'dropbox')).map((i) => toEntry(i, fs))
    },
    list,
    outputs: (entry) => (entry.kind === 'file' ? ['original'] : entry.kind === 'paper' ? ['html'] : []),
    fetchCall: (entry, _format, destFile) => copyFile(entry.location.fs, entry.location.remote, destFile)
  }
}
