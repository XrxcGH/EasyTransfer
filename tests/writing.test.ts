import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { words } from './helpers/spelling.json'

// The writing rules shared by the Groundwork repositories: American spelling, the Oxford comma, and no dashes.
const spelling: Record<string, string> = words
/** Two-part phrases that only look like a list with a missing comma. */
const NOT_LISTS = /sleeping and resuming/

export function problems(text: string, sentences: boolean): string[] {
  const found: string[] = []
  if (/[\u2013\u2014]/.test(text)) found.push('a long dash')
  for (const word of text.match(/[A-Za-z]+/g) ?? []) if (Object.hasOwn(spelling, word.toLowerCase())) found.push(`British spelling: ${word}`)
  if (/\be\.g\.|\bi\.e\.|\betc\.|\bsimply\b/i.test(text)) found.push('an abbreviation or a filler word')
  if (sentences) {
    for (const list of text.match(/\b[\w'-]+, [\w'-]+ (?:and|or) [\w'-]+/g) ?? []) if (!NOT_LISTS.test(list)) found.push(`no Oxford comma: ${list}`)
  }
  return found
}

test.each([
  ['Files \u2014 all of them', 'a long dash'], ['It was cancelled', 'British spelling: cancelled'],
  ['Docs, Sheets and Slides', 'no Oxford comma: Docs, Sheets and Slides'], ['files, e.g. photos', 'an abbreviation or a filler word']
])('catches %s', (text, problem) => { expect(problems(text, true)).toEqual([problem]) })
test('accepts plain American English', () => { expect(problems('Docs, Sheets, and Slides were canceled.', true)).toEqual([]) })

const OTHERS = /^(LICENSE|licenses\/|package-lock\.json|tests\/writing\.test\.ts|tests\/helpers\/spelling\.json|src\/renderer\/brand\/)/
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n')
  .filter((f) => /(\.(tsx?|mjs|js|css|html|md|yml|json)|^NOTICE)$/.test(f) && !OTHERS.test(f) && existsSync(f))

test('everything in the repository follows the writing rules', () => {
  expect(files.length).toBeGreaterThan(50)
  const found = files.flatMap((file) => readFileSync(file, 'utf8').split('\n')
    .flatMap((line, n) => problems(line, /\.(md|tsx)$|errors\.ts$|messages\.ts$|accounts\.ts$/.test(file)).map((p) => `${file}:${n + 1} ${p}`)))
  expect(found).toEqual([])
})
