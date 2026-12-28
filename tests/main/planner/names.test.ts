import { expect, test } from 'vitest'
import { claimNames, nameKey, safeName, splitExtension } from '../../../src/main/planner/names'

test('replaces what Windows cannot store with look-alikes', () => {
  expect(safeName('a:b?.txt', 'win32')).toEqual({ name: 'a：b？.txt', changed: true })
  expect(safeName('<>"/\\|*', 'win32').name).toBe('＜＞＂／＼｜＊')
  expect(safeName('tab\there', 'win32').name).toBe('tab_here')
})

test('avoids names Windows reserves', () => {
  expect(safeName('CON.txt', 'win32').name).toBe('CON_.txt')
  expect(safeName('lpt1', 'win32').name).toBe('lpt1_')
  expect(safeName('COM¹.log', 'win32').name).toBe('COM¹_.log')
  expect(safeName('CONtract.txt', 'win32').changed).toBe(false)
  expect(safeName('notes. ', 'win32').name).toBe('notes')
})

test('changes only what a Mac cannot store', () => {
  expect(safeName('a/b', 'darwin').name).toBe('a／b')
  expect(safeName('a:b', 'darwin').name).toBe('a：b')
  expect(safeName('what?.txt', 'darwin').changed).toBe(false)
})

test('never produces an empty name or one that leaves the folder', () => {
  for (const platform of ['win32', 'darwin'] as const) {
    for (const bad of ['', '.', '..', ' ', '../../etc', '..\\..\\x', '...', '\u0000']) {
      const { name } = safeName(bad, platform)
      expect(name).not.toBe('')
      expect(['.', '..']).not.toContain(name)
      expect(name).not.toMatch(platform === 'win32' ? /[/\\]/ : /\//)
    }
  }
  expect(safeName('..', 'darwin').name).toBe('．．')
})

test('leaves ordinary names alone', () => {
  expect(safeName('plan.docx', 'win32')).toEqual({ name: 'plan.docx', changed: false })
  expect(safeName('Übersicht 計画 🎉.pdf', 'win32').changed).toBe(false)
})

test('keeps clear of names the app uses for unfinished files', () => {
  expect(safeName('.easytransfer-1-pdf.part', 'darwin').changed).toBe(true)
})

test('shortens long names but keeps the extension and room for a number', () => {
  const windows = safeName('x'.repeat(300) + '.docx', 'win32')
  expect(windows.name.length).toBeLessThanOrEqual(245)
  expect(windows.name.endsWith('.docx')).toBe(true)
  const mac = safeName('é'.repeat(300) + '.docx', 'darwin')
  expect(Buffer.byteLength(mac.name)).toBeLessThanOrEqual(245)
  expect(mac.name).not.toContain('\ufffd')
})

test('sees names as equal when a disk would', () => {
  expect(nameKey('Cafe\u0301')).toBe(nameKey('caf\u00e9'))
  expect(nameKey('READ.me')).toBe(nameKey('read.ME'))
})

test('splits extensions without mistaking the rest of the name for one', () => {
  expect(splitExtension('a.b.txt')).toEqual(['a.b', '.txt'])
  expect(splitExtension('.gitignore')).toEqual(['.gitignore', ''])
  expect(splitExtension('Version 1. Final draft of the plan')).toEqual(['Version 1. Final draft of the plan', ''])
})

test('numbers a pair together', () => {
  const taken = new Set([nameKey('Plan.pdf')])
  expect(claimNames('Plan', ['.docx', '.pdf'], taken)).toEqual(['Plan (2).docx', 'Plan (2).pdf'])
  expect(claimNames('Plan', ['.docx', '.pdf'], taken)).toEqual(['Plan (3).docx', 'Plan (3).pdf'])
})

test('uses the first free number', () => {
  expect(claimNames('Budget', ['.xlsx'], new Set(['budget.xlsx', 'budget (2).xlsx']))).toEqual(['Budget (3).xlsx'])
  expect(claimNames('Photos', [''], new Set())).toEqual(['Photos'])
})
