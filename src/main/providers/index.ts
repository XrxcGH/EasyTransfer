import type { Registration } from '../registration'
import { createDrive } from './drive'
import { createDropbox } from './dropbox'
import { createHidrive } from './hidrive'
import type { Provider } from './types'

export type { Provider } from './types'

/** HiDrive is optional: it is left out if IONOS accounts turn out not to work. */
export interface Providers { drive: Provider; dropbox: Provider; hidrive?: Provider }

export const createProviders = (registration: Registration): Providers => ({
  drive: createDrive(registration), dropbox: createDropbox(registration), hidrive: createHidrive()
})
