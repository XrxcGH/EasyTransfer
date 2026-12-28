/** How long something may take, in milliseconds. GitHub's shared computers are slower, and their speed varies, so they get more time. */
export const limit = (ms: number): number => (process.env.CI ? ms * 3 : ms)
