import { z } from 'zod'
import type { Format, SourceEntry } from '../../shared/types'
import type { Registration } from '../registration'
import { askService, folder, listFolder, LOCAL, type Listed, type Provider } from './types'

const GOOGLE = 'application/vnd.google-apps.'
const EXPORTS: Record<string, Format> = {
  [`${GOOGLE}document`]: 'docx', [`${GOOGLE}spreadsheet`]: 'xlsx',
  [`${GOOGLE}presentation`]: 'pptx', [`${GOOGLE}drawing`]: 'svg'
}
const drives = z.object({ result: z.array(z.object({ id: z.string(), name: z.string() })).nullish() })
const about = z.object({ user: z.object({ permissionId: z.string().min(1) }) })
const account = (fs: string): string => fs.slice(0, fs.search(/[,:]/))

/** Folders are opened by ID, because Google allows several with the same name. */
function folderFs(parentFs: string, id: string): string {
  const shared = /,team_drive=([^,:]+)/.exec(parentFs)?.[1]
  return `${account(parentFs)},show_all_gdocs=true${shared ? `,team_drive=${shared}` : ''},root_folder_id=${id}:`
}

function toEntry(item: Listed, parentFs: string): SourceEntry {
  // For a shortcut, rclone gives the target's ID, a tab, then the shortcut's own ID.
  const id = item.ID?.split('\t')[0] ?? ''
  const google = item.MimeType.startsWith(GOOGLE)
  return {
    key: item.ID ?? '', name: item.Name,
    kind: item.IsDir ? 'folder' : !google ? 'file' : EXPORTS[item.MimeType] ? 'googleDoc' : 'unsupported',
    location: item.IsDir ? { fs: folderFs(parentFs, id), remote: '', id } : { fs: `${account(parentFs)}:`, remote: item.Path, id },
    size: item.IsDir || google || item.Size < 0 ? null : item.Size,
    modified: item.ModTime, hashes: item.Hashes ?? {}, mimeType: item.MimeType,
    webUrl: `https://drive.google.com/open?id=${id}`
  }
}

export function createDrive(registration: Registration): Provider {
  return {
    service: 'drive', displayName: 'Google Drive', hashType: 'md5',
    registered: Boolean(registration.googleId && registration.googleSecret),
    connectParams: () => ({
      type: 'drive',
      parameters: { client_id: registration.googleId, client_secret: registration.googleSecret, scope: 'drive.readonly' }
    }),
    whoIs: async (client, id, signal) =>
      (await askService(client, id, { url: 'https://www.googleapis.com/drive/v3/about?fields=user(permissionId)' }, about, signal)).user.permissionId,
    async roots(client, id) {
      const { result } = await client.call('backend/command', { command: 'drives', fs: `${id}:` }, drives)
      return [
        folder('My Drive', 'my-drive', `${id},show_all_gdocs=true:`),
        folder('Shared with me', 'shared-with-me', `${id},show_all_gdocs=true,shared_with_me=true:`),
        ...(result ?? []).map((d) => folder(d.name, d.id, `${id},show_all_gdocs=true,team_drive=${d.id},root_folder_id=${d.id}:`, '', d.id))
      ]
    },
    async list(client, parent, signal) {
      const items = await listFolder(client, parent.location.fs, '', 'md5', signal)
      return items.map((i) => toEntry(i, parent.location.fs))
    },
    outputs(entry, formats) {
      if (entry.kind === 'file') return ['original']
      const office = EXPORTS[entry.mimeType]
      if (entry.kind !== 'googleDoc' || !office) return []
      return [...(formats.office ? [office] : []), ...(formats.pdf ? ['pdf' as const] : [])]
    },
    fetchCall(entry, format, destFile) {
      const fs = format === 'original' ? `${account(entry.location.fs)}:` : `${account(entry.location.fs)},export_formats=${format}:`
      return { method: 'backend/command', params: { command: 'copyid', fs, arg: [entry.location.id, LOCAL + destFile] } }
    }
  }
}
