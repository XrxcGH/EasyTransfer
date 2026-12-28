import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { startEngine, type Engine, type SecretBox } from '../../src/main/engine/process'

export const binary = resolve('resources/rclone', `${process.platform}-${process.arch}`,
  process.platform === 'win32' ? 'rclone.exe' : 'rclone')

/** A Mac clones a local file at once, which leaves nothing to slow down or stop. This makes it copy, as from a real service. */
export const REAL_COPY = ':local,encoding=None,no_clone=true:'
export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'et-test-'))

/** Reversible stand-in for the system keychain. */
export const secrets: SecretBox = {
  encrypt: (text) => Buffer.from(text, 'utf8').map((b) => b ^ 0x5a) as Buffer,
  decrypt: (data) => Buffer.from(data.map((b) => b ^ 0x5a)).toString('utf8')
}

export const testEngine = (dataDir = tempDir()): Promise<Engine> => startEngine({ binary, dataDir, secrets })
