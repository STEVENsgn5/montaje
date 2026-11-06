export {}

declare global {
  interface Window {
    montaje: {
      rpc: <T = any>(method: string, ...args: unknown[]) => Promise<T>
      on: (channel: string, fn: (payload: any) => void) => () => void
      pathForFile: (file: File) => string
      engine: {
        ready: () => void
        onRequest: (fn: (req: { id: string; kind: string; payload: any }) => void) => void
        reply: (id: string, result: unknown, error?: string) => void
        progress: (id: string, progress: number) => void
        open: (path: string) => Promise<string>
        write: (handle: string, position: number, data: Uint8Array) => Promise<void>
        close: (handle: string) => Promise<void>
      }
    }
  }
}
