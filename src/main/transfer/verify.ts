import { open, stat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import yauzl from 'yauzl'
import { z } from 'zod'
import type { CheckResult, Format, SourceEntry } from '../../shared/types'
import type { EngineClient } from '../engine/client'
import { LOCAL } from '../providers/types'

export class CheckFailed extends Error {
  constructor(readonly why: string) {
    super(why)
    this.name = 'CheckFailed'
  }
}

const hashReply = z.object({ hash: z.string() })

export async function hashLocal(client: EngineClient, file: string, hashType: string): Promise<string> {
  const params = { fs: LOCAL + dirname(file), remote: basename(file), hashType }
  return (await client.call('operations/hashsumfile', params, hashReply)).hash
}

async function isOffice(file: string): Promise<boolean> {
  try {
    const archive = await yauzl.openPromise(file)
    try {
      for await (const entry of archive.eachEntry()) if (entry.fileName === '[Content_Types].xml') return true
    } finally {
      archive.close()
    }
  } catch { /* not a complete zip */ }
  return false
}

async function edges(file: string, size: number): Promise<{ start: string; end: string }> {
  const handle = await open(file)
  try {
    const read = async (from: number): Promise<string> => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, from)
      return buffer.subarray(0, bytesRead).toString('latin1')
    }
    return { start: await read(0), end: await read(Math.max(0, size - 1024)) }
  } finally {
    await handle.close()
  }
}

/** Checks a fetched file before it gets its final name. */
export async function verify(client: EngineClient, file: string, entry: SourceEntry, format: Format, hashType: string): Promise<CheckResult> {
  const { size } = await stat(file)
  if (format === 'original') {
    if (entry.size !== null && size !== entry.size) throw new CheckFailed(`size ${size}, expected ${entry.size}`)
    const expected = entry.hashes[hashType]
    if (!expected) return 'sizeMatched'
    if (await hashLocal(client, file, hashType) !== expected) throw new CheckFailed(`${hashType} checksum differs`)
    return 'verified'
  }
  if (size === 0) throw new CheckFailed('empty export')
  let good: boolean
  if (format === 'pdf') {
    const { start, end } = await edges(file, size)
    good = start.startsWith('%PDF-') && end.includes('%%EOF')
  } else if (format === 'svg' || format === 'html') {
    const { start } = await edges(file, size)
    good = format === 'svg' ? start.includes('<svg') : start.includes('<')
  } else {
    good = await isOffice(file)
  }
  if (!good) throw new CheckFailed(`not a complete ${format} file`)
  return 'exported'
}
