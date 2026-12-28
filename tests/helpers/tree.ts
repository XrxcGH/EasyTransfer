import type { Provider } from '../../src/main/providers'
import type { Format, SourceEntry } from '../../src/shared/types'

/** A service made of folders held in memory, keyed by folder key. */
export function treeProvider(tree: Record<string, SourceEntry[] | Error>): Provider {
  return {
    service: 'drive', displayName: 'Google Drive', registered: true, hashType: 'md5',
    connectParams: () => ({ type: 'test', parameters: {} }),
    whoIs: () => Promise.resolve('someone'),
    roots: () => Promise.resolve([]),
    list(_client, folder) {
      const found = tree[folder.key]
      return found instanceof Error ? Promise.reject(found) : Promise.resolve(found ?? [])
    },
    outputs: (entry, formats): Format[] => entry.kind === 'file' ? ['original']
      : entry.kind === 'googleDoc' ? [...(formats.office ? ['docx' as const] : []), ...(formats.pdf ? ['pdf' as const] : [])] : [],
    fetchCall: () => ({ method: 'none', params: {} })
  }
}
