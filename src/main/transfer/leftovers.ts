import { readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { PART_PREFIX } from '../planner/names'
import type { PlannedItem } from '../../shared/types'

/** The folders that can hold an item's temporary files. */
export const foldersOf = (item: PlannedItem): string[] => (item.entry.kind === 'folder' ? [] : item.outputs.map((o) => dirname(o.relPath)))

/** Removes one transfer's unfinished files, which a crash can leave behind. The engine adds its own ending to their names. */
export async function removeLeftovers(destRoot: string, tag: string, folders: Iterable<string>, signal?: AbortSignal): Promise<void> {
  for (const folder of folders) {
    if (signal?.aborted) return
    const names = await readdir(join(destRoot, folder)).catch(() => [])
    for (const name of names) {
      if (name.startsWith(`${PART_PREFIX}${tag}-`)) await rm(join(destRoot, folder, name), { force: true }).catch(() => {})
    }
  }
}
