import type { Format, SourceEntry } from '../../shared/types'
import { copyFile, folder, listFolder, type Provider } from './types'

/**
 * Stands in for Google Drive using a folder on this computer. Only whole-app tests use it, never an installed app.
 * "name~2.txt" is listed as a second "name.txt", ".gdoc.docx" as a Google Doc and ".form" as a Google Form.
 */
export function createTestProvider(root: string): Provider {
  // Without no_clone, a Mac would clone each file at once instead of copying it.
  const fs = `:local,encoding=None,no_clone=true:${root}`
  const list: Provider['list'] = async (client, at, signal) =>
    (await listFolder(client, fs, at.location.remote, 'md5', signal)).map((i): SourceEntry => {
      const doc = i.Name.endsWith('.gdoc.docx')
      return {
        key: i.Path, name: i.Name.replace(/~\d+(?=\.|$)/, '').replace(/\.gdoc\.docx$|\.form$/, ''),
        kind: i.IsDir ? 'folder' : doc ? 'googleDoc' : i.Name.endsWith('.form') ? 'unsupported' : 'file',
        location: { fs, remote: i.Path, id: null }, size: i.IsDir || doc ? null : i.Size, modified: i.ModTime,
        hashes: doc ? {} : i.Hashes ?? {}, mimeType: i.MimeType, webUrl: 'https://drive.google.com/open?id=test'
      }
    })
  return {
    service: 'drive', displayName: 'Google Drive', registered: true, hashType: 'md5',
    connectParams: () => ({ type: 'alias', parameters: { remote: root } }),
    whoIs: () => Promise.resolve('test'),
    roots: () => Promise.resolve([folder('My Drive', 'my-drive', fs)]),
    list,
    outputs: (entry): Format[] => (entry.kind === 'file' ? ['original'] : entry.kind === 'googleDoc' ? ['docx'] : []),
    fetchCall: (entry, _format, destFile) => copyFile(fs, entry.location.remote, destFile)
  }
}
