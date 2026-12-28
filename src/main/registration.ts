// Filled in at build time from .env.local by electron.vite.config.ts.
declare const __GOOGLE_CLIENT_ID__: string
declare const __GOOGLE_CLIENT_SECRET__: string
declare const __DROPBOX_APP_KEY__: string
declare const __DROPBOX_APP_SECRET__: string

export interface Registration { googleId: string; googleSecret: string; dropboxKey: string; dropboxSecret: string }

export const builtInRegistration = (): Registration => ({
  googleId: __GOOGLE_CLIENT_ID__, googleSecret: __GOOGLE_CLIENT_SECRET__,
  dropboxKey: __DROPBOX_APP_KEY__, dropboxSecret: __DROPBOX_APP_SECRET__
})
