import { expect, test } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { folders, launch, snapshot, write } from './app'

test('scans, picks a file from the list, leaves a type out, and copies the rest', async () => {
  const f = folders()
  write(f.source, {
    'Photos/2025/beach.jpg': Buffer.alloc(200_000, 7), 'Photos/2025/beach copy.jpg': Buffer.alloc(200_000, 7), 'Photos/cache.tmp': Buffer.alloc(50_000, 1),
    'Backups/old.zip': Buffer.alloc(400_000, 3), 'Backups/list.txt': 'list', 'Survey.form': ''
  })
  const before = snapshot(f.source)
  const { app, page } = await launch(f)
  const problems: string[] = []
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  await page.getByRole('button', { name: 'Scan whole account' }).click()
  await expect(page.getByText('6 files, 850 KB')).toBeVisible()
  await page.getByRole('button', { name: 'Open My Drive' }).click()
  await expect(page.getByRole('treeitem', { name: 'Photos' })).toContainText('53%')

  // Everything still fits in the smallest window.
  const resize = (width: number, height: number) => app.evaluate(({ BrowserWindow }, [w, h]) => { BrowserWindow.getAllWindows()[0]!.setSize(w!, h!) }, [width, height])
  await resize(820, 560)
  await page.waitForFunction(() => window.innerWidth < 900)
  const cutOff = () => page.evaluate(() => [...document.querySelectorAll('.source, .tabs, .panel, .tree, .scan-list li, [role=treeitem]')]
    .filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => `${e.className || e.role} ${e.scrollWidth} > ${e.clientWidth}`))
  const widthOf = async (text: string): Promise<number> => (await page.locator('.panel .name', { hasText: text }).first().boundingBox())!.width
  expect(await cutOff()).toEqual([])
  expect(await widthOf('Photos')).toBeGreaterThan(70)
  await expect(page.getByText("Can't be copied")).toBeVisible()
  for (const tab of ['Types', 'Files', 'Duplicates']) {
    await page.getByRole('tab', { name: tab }).click()
    await page.locator('.scan-list li').first().waitFor()
    expect(await cutOff()).toEqual([])
    expect(await widthOf(tab === 'Types' ? '.zip' : 'beach')).toBeGreaterThan(90)
  }
  if (process.env.SHOTS) for (const tab of ['Folders', 'Files', 'Types']) { await page.getByRole('tab', { name: tab }).click(); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/small-${tab}.png` }) }
  await resize(1100, 760)

  await page.getByRole('tab', { name: 'Duplicates' }).click()
  await expect(page.getByText('Same contents')).toBeVisible()
  await page.getByRole('tab', { name: 'Map' }).click()
  await page.getByRole('button', { name: /^Open My Drive/ }).click()
  await expect(page.getByRole('button', { name: /^Open Photos/ })).toBeVisible()
  await page.getByRole('tab', { name: 'Types' }).click()
  await page.getByRole('button', { name: 'Leave out .zip' }).click()
  await page.getByRole('tab', { name: 'Files' }).click()
  await page.getByRole('checkbox', { name: 'Choose My Drive/Photos/2025/beach.jpg' }).click()
  await page.getByRole('tab', { name: 'Folders' }).click()
  await page.getByRole('checkbox', { name: 'Choose Backups' }).check()
  await page.getByRole('button', { name: 'Choose folder' }).click()
  await expect(page.getByText('200 KB in 2 files')).toBeVisible()

  await page.getByRole('button', { name: 'Review copy' }).click()
  await expect(page.getByText('1 file left out by your filter')).toBeVisible()
  await page.getByRole('button', { name: 'Start copying' }).click()
  await expect(page.getByRole('heading', { name: 'Finished', exact: false })).toBeVisible({ timeout: 30_000 })
  await expect(page.getByText('1 file left out by your filter')).toBeVisible()
  const copied = Object.keys(snapshot(join(f.dest, readdirSync(f.dest)[0]!)))
  expect(copied).toEqual(['My Drive', 'My Drive/Backups', 'My Drive/Backups/list.txt', 'My Drive/Photos', 'My Drive/Photos/2025', 'My Drive/Photos/2025/beach.jpg'])
  expect(snapshot(f.source)).toEqual(before)
  expect(problems).toEqual([])
  await app.close()
})
