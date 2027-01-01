// Checks that the files installed apps update from are all there and match the installers.
// Usage: node scripts/check-release.mjs <folder> win|mac ...
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const FEEDS = {
  win: { feed: 'latest.yml', installer: (v) => `OverEasy-${v}-setup.exe` },
  mac: { feed: 'latest-mac.yml', installer: (v) => `OverEasy-${v}-mac.dmg` }
}

/** What is wrong, as one line each. Empty means the release is complete. */
export function checkRelease(folder, version, platforms) {
  const problems = []
  for (const platform of platforms) {
    const { feed, installer } = FEEDS[platform]
    const path = join(folder, feed)
    if (!existsSync(path)) { problems.push(`${feed} is missing`); continue }
    const text = readFileSync(path, 'utf8')
    const said = /^version: *'?([^'\r\n]+)/m.exec(text)?.[1]
    if (said !== version) problems.push(`${feed} is for version ${said}, not ${version}`)
    const files = [...text.matchAll(/^ *- url: *(\S+)\r?\n *sha512: *(\S+)\r?\n *size: *(\d+)/gm)]
    const name = installer(version)
    if (!files.some(([, url]) => url === name)) problems.push(`${feed} does not list ${name}`)
    for (const [, url, sha512, size] of files) {
      const file = join(folder, url)
      if (!existsSync(file)) { problems.push(`${url} is missing`); continue }
      if (statSync(file).size !== Number(size)) problems.push(`${url} is not the size ${feed} gives`)
      if (createHash('sha512').update(readFileSync(file)).digest('base64') !== sha512) problems.push(`${url} does not match its hash in ${feed}`)
    }
    if (!existsSync(join(folder, `${name}.blockmap`))) problems.push(`${name}.blockmap is missing`)
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, ...platforms] = process.argv.slice(2)
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const problems = checkRelease(folder, version, platforms)
  for (const problem of problems) console.error(`::error::${problem}`)
  if (problems.length > 0 || platforms.length === 0) process.exit(1)
  console.log(`The update files for ${platforms.join(' and ')} ${version} are complete`)
}
