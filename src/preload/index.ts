import { contextBridge, ipcRenderer } from 'electron'
import { CHANNEL, METHODS, type Bridge, type Method } from '../shared/ipc'

const bridge: Bridge = {
  call: (method: Method, args: unknown[]) => {
    if (!METHODS.includes(method)) throw new Error('Unknown request')
    return ipcRenderer.invoke(CHANNEL, method, args)
  },
  listen: (name, callback) => {
    if (name !== 'progress' && name !== 'found' && name !== 'updates') throw new Error('Unknown event')
    const listener = (_event: unknown, value: unknown): void => { callback(value) }
    ipcRenderer.on(`${CHANNEL}:${name}`, listener)
    return () => { ipcRenderer.off(`${CHANNEL}:${name}`, listener) }
  }
}
contextBridge.exposeInMainWorld('bridge', bridge)
