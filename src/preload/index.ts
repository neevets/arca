import { contextBridge, ipcRenderer } from 'electron'
import { CHANNELS } from '@shared/ipc/channels'

/**
 * Se expone un objeto congelado con una función por canal permitido. El renderer no
 * tiene acceso a ipcRenderer ni puede invocar canales que no estén en la lista.
 */
const api: Record<string, (input: unknown) => Promise<unknown>> = {}
for (const channel of CHANNELS) {
  api[channel] = (input: unknown) => ipcRenderer.invoke(channel, input)
}

contextBridge.exposeInMainWorld('arca', Object.freeze(api))
