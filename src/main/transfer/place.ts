import fs from 'node:fs/promises'

const code = (e: unknown): string | undefined => (e as NodeJS.ErrnoException).code

/** Gives a finished file its final name. Never replaces anything that is already there. */
export async function place(tempFile: string, finalFile: string): Promise<'placed' | 'nameTaken'> {
  try {
    await fs.link(tempFile, finalFile) // fails if the name exists
    await fs.rm(tempFile, { force: true }).catch(() => {}) // the finished file is in place either way
    return 'placed'
  } catch (e) {
    if (code(e) === 'EEXIST') return 'nameTaken'
    if (code(e) === 'ENOENT') throw e
  }
  // Some drives, such as exFAT, have no links. Reserve the name with an empty file of our own, then replace only that.
  try {
    await (await fs.open(finalFile, 'wx')).close()
  } catch (e) {
    if (code(e) === 'EEXIST') return 'nameTaken'
    throw e
  }
  try {
    await fs.rename(tempFile, finalFile)
  } catch (e) {
    await fs.rm(finalFile, { force: true })
    throw e
  }
  return 'placed'
}
