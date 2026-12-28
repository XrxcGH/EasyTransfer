import { expect, test } from '@playwright/test'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { docx } from '../helpers/files'
import { crash, folders, launch, review, snapshot, write, type Folders } from './app'

function sample(): Folders {
  const f = folders()
  write(f.source, {
    'Photos/2025/beach.jpg': Buffer.alloc(200_000, 7), 'Photos/Empty/': '', 'Notes/name.txt': 'one', 'Notes/name~2.txt': 'two',
    'Notes/Café ñ 文書.txt': 'accents', 'Notes/CON.txt': 'device name', 'Notes/Plan.gdoc.docx': docx(), 'Survey.form': 'x', 'top.txt': 'top'
  })
  return f
}
const saved = (f: Folders): string => join(f.dest, readdirSync(f.dest).find((n) => n.startsWith('Test account'))!, 'My Drive')

test('copies a tree as planned and accounts for all of it', async () => {
  const f = sample()
  const before = snapshot(f.source)
  const { app, page } = await launch(f)
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  if (process.env.SHOTS) { await page.getByRole('treeitem').first().waitFor(); await page.screenshot({ path: `${process.env.SHOTS}/choose.png` }) }
  await review(page)
  await expect(page.getByText("1 item can't be copied")).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/review.png` })
  await page.getByRole('button', { name: 'Start copying' }).click()
  await expect(page.getByRole('heading', { name: 'Finished with 1 item to check' })).toBeVisible({ timeout: 30_000 })
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/report.png` })
    for (const name of ['Past copies', 'Accounts', 'Settings']) {
      await page.getByRole('button', { name }).click()
      await page.getByRole('heading', { name }).waitFor()
      await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })
    }
    await page.getByRole('radio', { name: 'Light' }).check()
    await page.getByRole('button', { name: 'New copy' }).click()
    await page.getByRole('button', { name: 'Open My Drive' }).click()
    await page.getByRole('checkbox', { name: 'Choose Notes' }).check()
    await page.screenshot({ path: `${process.env.SHOTS}/light.png` })
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('radio', { name: 'Graphite' }).check()
    await page.screenshot({ path: `${process.env.SHOTS}/graphite.png` })
  }

  const copy = snapshot(saved(f))
  const names = Object.keys(copy)
  expect(names).toEqual(expect.arrayContaining([
    'Notes', 'Notes/Café ñ 文書.txt', 'Notes/Plan.docx', 'Notes/name (2).txt', 'Notes/name.txt', 'Photos/2025/beach.jpg', 'Photos/Empty', 'top.txt']))
  expect(names.filter((n) => n.startsWith('Notes/'))).toHaveLength(5)
  expect(names.some((n) => n.includes('easytransfer') || n.includes('Survey'))).toBe(false)
  expect(snapshot(f.source)).toEqual(before)
  expect(problems).toEqual([])
  await app.close()
})

test('copying again adds only what changed, and never overwrites', async () => {
  const f = sample()
  const first = await launch(f)
  await review(first.page, ['Notes', 'top.txt'])
  await first.page.getByRole('button', { name: 'Start copying' }).click()
  await expect(first.page.getByRole('heading', { name: /^Finished/ })).toBeVisible({ timeout: 30_000 })
  const before = snapshot(saved(f))

  writeFileSync(join(f.source, 'top.txt'), 'edited since')
  await first.page.getByRole('button', { name: 'Past copies' }).click()
  await first.page.getByRole('button', { name: 'Copy again' }).click()
  await first.page.getByRole('button', { name: 'Start copying' }).click()
  await expect(first.page.getByRole('heading', { name: /^Finished/ })).toBeVisible({ timeout: 30_000 })
  const { 'top (2).txt': added, ...rest } = snapshot(saved(f))
  expect(added).toBeDefined()
  expect(rest).toEqual(before)
  expect(readFileSync(join(saved(f), 'top (2).txt'), 'utf8')).toBe('edited since')
  await first.app.close()
})

test('carries on after being shut down in the middle', async () => {
  const f = folders()
  write(f.source, Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`Many/file ${n}.bin`, Buffer.alloc(300_000, n % 251)])))
  const first = await launch(f)
  await review(first.page)
  await first.page.getByRole('button', { name: 'Start copying' }).click()
  const many = (): string[] => (readdirSync(f.dest).length > 0 && existsSync(join(saved(f), 'Many')) ? readdirSync(join(saved(f), 'Many')) : [])
  await expect.poll(() => many().length, { intervals: [20] }).toBeGreaterThan(20)
  if (process.env.SHOTS) await first.page.screenshot({ path: `${process.env.SHOTS}/copying.png` })
  await crash(first.app)
  const finished = Object.entries(snapshot(saved(f))).filter(([name]) => name.startsWith('Many/file'))
  expect(finished.length).toBeLessThan(300)

  const second = await launch(f)
  await expect(second.page.getByRole('heading', { name: 'Copy paused' })).toBeVisible()
  await second.page.getByRole('button', { name: 'Resume' }).click()
  await expect(second.page.getByRole('heading', { name: 'Finished' })).toBeVisible({ timeout: 50_000 })
  const after = snapshot(saved(f))
  expect(Object.keys(after)).toHaveLength(301) // the files and their folder, with no numbered or half-written extras
  for (const [name, about] of finished) expect(after[name]).toBe(about)
  await second.app.close()
  rmSync(f.dest, { recursive: true })
})
