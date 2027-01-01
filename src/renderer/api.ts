import type { Api, Bridge, Method, UpdateStatus } from '../shared/ipc'
import type { Progress } from '../shared/types'

/** An error with words for people. The raw text is only for "Details". */
export class ApiError extends Error {
  constructor(message: string, readonly details: string) { super(message) }
}

export function createApi(bridge: Bridge): Api {
  const call = (method: Method) => async (...args: unknown[]): Promise<never> => {
    const reply = await bridge.call(method, args)
    if (!reply.ok) throw new ApiError(reply.message, reply.details)
    return reply.value as never
  }
  return {
    accounts: {
      services: call('accounts.services'), list: call('accounts.list'), connect: call('accounts.connect'),
      cancelConnect: call('accounts.cancelConnect'), reconnect: call('accounts.reconnect'), paused: call('accounts.paused'), remove: call('accounts.remove')
    },
    browse: { roots: call('browse.roots'), list: call('browse.list'), size: call('browse.size') },
    plan: {
      chooseFolder: call('plan.chooseFolder'), freeBytes: call('plan.freeBytes'), create: call('plan.create'), cancel: call('plan.cancel'),
      onFound: (callback) => bridge.listen('found', (n) => { callback(n as number) })
    },
    scan: {
      start: call('scan.start'), discard: call('scan.discard'), inside: call('scan.inside'), files: call('scan.files'),
      types: call('scan.types'), duplicates: call('scan.duplicates'), sameFiles: call('scan.sameFiles'), total: call('scan.total'), exportCsv: call('scan.exportCsv')
    },
    transfers: {
      start: call('transfers.start'), pause: call('transfers.pause'), resume: call('transfers.resume'), cancel: call('transfers.cancel'),
      retryFailed: call('transfers.retryFailed'), copyAgain: call('transfers.copyAgain'), history: call('transfers.history'),
      report: call('transfers.report'), items: call('transfers.items'), exportCsv: call('transfers.exportCsv'),
      openFolder: call('transfers.openFolder'), current: call('transfers.current'), sizes: call('transfers.sizes'),
      onProgress: (callback) => bridge.listen('progress', (p) => { callback(p as Progress) })
    },
    updates: {
      status: call('updates.status'), check: call('updates.check'), get: call('updates.get'), setAutomatic: call('updates.setAutomatic'),
      onChange: (callback) => bridge.listen('updates', (s) => { callback(s as UpdateStatus) })
    },
    openLink: call('openLink'),
    setMode: call('setMode')
  }
}
