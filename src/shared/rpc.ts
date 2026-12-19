// Tiempo límite del RPC entre la interfaz (o quien la maneje por depuración) y el proceso principal.

export const RPC_TIMEOUT_MS = 30_000

/** Métodos que pueden tardar lo que haga falta: procesan medios, llaman a un modelo o esperan a la persona. */
const UNLIMITED = new Set([
  'media.pick', 'media.import', 'media.analyze', 'media.reframe', 'media.matte', 'media.generateImage',
  'anim.useTemplate', 'anim.render', 'export.start', 'export.to', 'tools.run', 'library.addStyleExample',
  'agents.start', 'agents.revert',
  // El llavero de macOS puede pedir permiso.
  'settings.setSecret'
])

export function withTimeout<T>(method: string, call: Promise<T>, ms = RPC_TIMEOUT_MS): Promise<T> {
  if (UNLIMITED.has(method)) return call
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(
      `RawCut no respondió a «${method}» en ${ms / 1000} s. El proceso principal puede estar bloqueado (¿hay un diálogo abierto?). ` +
      'La operación podría completarse más tarde: comprueba el estado antes de repetirla. Registro: ~/Library/Logs/RawCut/main.log'
    )), ms)
    call.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}
