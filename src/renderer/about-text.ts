import license from '../../LICENSE?raw'
import notices from '../../licenses/THIRD-PARTY-NOTICES.md?raw'
import { APP_NAME } from '../shared/app-info'
import font from './brand/fonts/OFL.txt?raw'

export const LICENSE = license
/** Without the marks that only format it on GitHub. */
export const NOTICES = `${notices.replace(/^```.*\n/gm, '').replace(/^#+ /gm, '').replaceAll('`', '')}\nHanken Grotesk\n\n${font}`
/** A promise to people. Its words are approved, so ask before changing them. */
export const PRIVACY = `${APP_NAME} has no server and no tracking. Files go straight from your online drive to your computer. You sign in on the service's own page, so ${APP_NAME} never sees your password. Your sign-ins are kept in an encrypted file on this computer. Another program running under your computer account could still ask for the key to it. Your past copies, including file names, are also saved on this computer. ${APP_NAME} never changes your online files. Dropbox's sign-in also allows editing, but ${APP_NAME} never uses it.`
