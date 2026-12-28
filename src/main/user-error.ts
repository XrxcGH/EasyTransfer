/** An error whose message is written for the person using the app. The raw text goes under "Details". */
export class UserError extends Error {
  constructor(message: string, readonly details: string = '') {
    super(message)
    this.name = 'UserError'
  }
}

export const rawText = (e: unknown): string => (e instanceof UserError ? e.details : e instanceof Error ? e.message : String(e))
