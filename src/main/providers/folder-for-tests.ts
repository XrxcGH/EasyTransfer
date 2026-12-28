import type { Format, SourceEntry } from '../../shared/types'
import { copyFile, listFolder, type Provider } from './types'

/**
 * Stands in for Google Drive using a folder on this computer. Only whole-app tests use it, never an installed app.
 * "name~2.txt" is listed as a second "name.txt", ".gdoc.docx" as a Google Doc and ".form" as a Google Form.
 */
export function createTestProvider(root: string): Provider {
  const fs = `:local,encoding=None:${root}`
  const list: Provider['list'] = async (client, folder, signal) =>
    (await listFolder(client, fs, folder.location.remote, 'md5', signal)).map((i): SourceEntry => {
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
    roots: (client) => list(client, { location: { fs, remote: '', id: null } } as SourceEntry),
    list,
    outputs: (entry): Format[] => (entry.kind === 'file' ? ['original'] : entry.kind === 'googleDoc' ? ['docx'] : []),
    fetchCall: (entry, _format, destFile) => copyFile(fs, entry.location.remote, destFile)
  }
}
