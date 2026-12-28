import { expect, test } from 'vitest'
import { EngineError } from '../../../src/main/engine/client'
import { classify, friendlyMessage } from '../../../src/main/transfer/errors'

const raw = (text: string, status = 500): EngineError => new EngineError(status, text)

test.each([
  ['googleapi: Error 403: Rate Limit Exceeded, rateLimitExceeded', { kind: 'retry', network: false }],
  ['too_many_requests/..', { kind: 'retry', network: false }],
  ['googleapi: Error 503: Backend Error, backendError', { kind: 'retry', network: false }],
  ['Get "https://www.googleapis.com/drive": dial tcp: lookup www.googleapis.com: no such host', { kind: 'retry', network: true }],
  ['read tcp 10.0.0.2:5000: wsarecv: An existing connection was forcibly closed by the remote host.', { kind: 'retry', network: true }],
  ['unexpected EOF', { kind: 'retry', network: true }],
  ['couldn\'t fetch token: invalid_grant: maybe token expired? - try refreshing', { kind: 'pause', reason: 'signIn' }],
  ['expired_access_token/', { kind: 'pause', reason: 'signIn' }],
  ['write D:\\x: There is not enough space on the disk.', { kind: 'pause', reason: 'diskFull' }],
  ['write /Volumes/x: no space left on device', { kind: 'pause', reason: 'diskFull' }],
  ['googleapi: Error 403: Daily Limit Exceeded, dailyLimitExceeded', { kind: 'pause', reason: 'dailyLimit' }],
  ['googleapi: Error 403: The download quota for this file has been exceeded, downloadQuotaExceeded', { kind: 'item' }],
  ['object not found', { kind: 'item' }],
  ['something new', { kind: 'item' }]
])('sorts "%s"', (text, expected) => { expect(classify(raw(text))).toEqual(expected) })

test('recognizes a full disk reported by this computer', () => {
  expect(classify(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toEqual({ kind: 'pause', reason: 'diskFull' })
})

test('treats a stopped engine as temporary', () => {
  expect(classify(raw('engine not reachable', 0))).toEqual({ kind: 'retry', network: false })
})

test('does not mistake numbers in a file name for an error code', () => {
  expect(classify(raw('failed to open "Invoice 503 429 401.pdf": object not found'))).toEqual({ kind: 'item' })
})

test.each([
  ['object not found', 'It was moved or deleted at the source.'],
  ['googleapi: Error 403: This file cannot be downloaded by the user., cannotDownloadFile', "The owner doesn't allow it to be downloaded."],
  ['googleapi: Error 403: This file is too large to be exported., exportSizeLimitExceeded', 'It is too large for Google to convert. The limit is about 10 MB.'],
  ['something new', "It couldn't be copied."]
])('explains "%s"', (text, expected) => { expect(friendlyMessage(raw(text))).toBe(expected) })

test('never shows raw text', () => {
  expect(friendlyMessage(raw('googleapi: Error 999: oops'))).not.toMatch(/googleapi|999/)
})
