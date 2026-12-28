import { basename, dirname } from 'node:path'
import { z } from 'zod'
import type { Format, GoogleFormats, ServiceId, SourceEntry } from '../../shared/types'
import type { EngineClient } from '../engine/client'

export interface Provider {
  service: ServiceId
  displayName: string
  /** False when this build has no app registration for the service. */
  registered: boolean
  /** The checksum the service reports, computed locally to verify a copy. */
  hashType: string
  connectParams(): { type: string; parameters: Record<string, string> }
  roots(client: EngineClient, accountId: string): Promise<SourceEntry[]>
  list(client: EngineClient, folder: SourceEntry, signal?: AbortSignal): Promise<SourceEntry[]>
  outputs(entry: SourceEntry, formats: GoogleFormats): Format[]
  fetchCall(entry: SourceEntry, format: Format, destFile: string): { method: string; params: object }
}

const listed = z.object({
  Path: z.string(), Name: z.string(), Size: z.number(), MimeType: z.string().default(''), ModTime: z.string(),
  IsDir: z.boolean(), ID: z.string().optional(), Hashes: z.record(z.string(), z.string()).optional()
})
export type Listed = z.infer<typeof listed>
const reply = z.object({ list: z.array(listed).nullable() })

/** Lists one folder. Never recursive, so progress and errors stay per folder. */
export async function listFolder(client: EngineClient, fs: string, remote: string, hashType: string, signal?: AbortSignal): Promise<Listed[]> {
  const opt = { showHash: true, hashTypes: [hashType] }
  return (await client.call('operations/list', { fs, remote, opt }, reply, signal)).list ?? []
}

/** File names are already safe for this computer, so rclone must not re-encode them. */
export const LOCAL = ':local,encoding=None:'

export function copyFile(srcFs: string, srcRemote: string, destFile: string): { method: string; params: object } {
  return { method: 'operations/copyfile', params: { srcFs, srcRemote, dstFs: LOCAL + dirname(destFile), dstRemote: basename(destFile) } }
}

export function folder(name: string, key: string, fs: string, remote = '', id: string | null = null): SourceEntry {
  return {
    key, name, kind: 'folder', location: { fs, remote, id }, size: null, modified: new Date(0).toISOString(),
    hashes: {}, mimeType: 'inode/directory', webUrl: null
  }
}
