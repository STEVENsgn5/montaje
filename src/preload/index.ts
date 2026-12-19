import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { withTimeout } from '@shared/rpc'

contextBridge.exposeInMainWorld('montaje', {
  rpc: (method: string, ...args: unknown[]) => withTimeout(method, ipcRenderer.invoke('rpc', method, args)),
  on: (channel: string, fn: (payload: any) => void) => {
    const listener = (_e: unknown, payload: unknown) => fn(payload)
    ipcRenderer.on(channel, listener)
    return () => { ipcRenderer.removeListener(channel, listener) }
  },
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  engine: {
    ready: () => ipcRenderer.send('engine:ready'),
    onRequest: (fn: (req: { id: string; kind: string; payload: any }) => void) => { ipcRenderer.on('engine:request', (_e, req) => fn(req)) },
    reply: (id: string, result: unknown, error?: string) => ipcRenderer.send('engine:reply', { id, result, error }),
    progress: (id: string, progress: number) => ipcRenderer.send('engine:progress', { id, progress }),
    open: (path: string) => ipcRenderer.invoke('engine:open', path),
    write: (handle: string, position: number, data: Uint8Array) => ipcRenderer.invoke('engine:write', handle, position, data),
    close: (handle: string) => ipcRenderer.invoke('engine:close', handle)
  }
})
