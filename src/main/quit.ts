// Salida de la app. El aviso de «hay trabajos en curso» nunca puede bloquear el proceso principal:
// con un diálogo síncrono dejaban de responder el RPC y el servidor MCP hasta que alguien lo cerrara.

export interface QuitDeps {
  /** Trabajos y corridas de agentes en curso. */
  busy: () => number
  /** Pregunta a la persona sin bloquear; true = salir de todos modos. */
  confirm: () => Promise<boolean>
  flush: () => void
  quit: () => void
  log: (level: 'INFO' | 'ERROR', message: string, error?: unknown) => void
}

export function createQuitGuard(deps: QuitDeps) {
  let confirmed = false
  let asking = false
  return (event: { preventDefault: () => void }) => {
    const busy = confirmed ? 0 : deps.busy()
    if (!busy) {
      deps.log('INFO', 'Saliendo')
      deps.flush()
      return
    }
    event.preventDefault()
    deps.log('INFO', `Salida en espera: ${busy} trabajos en curso${asking ? ' (ya se está preguntando)' : ''}`)
    if (asking) return
    asking = true
    deps.confirm()
      .then((yes) => {
        deps.log('INFO', yes ? 'Salida confirmada' : 'Salida cancelada: seguir trabajando')
        if (!yes) return
        confirmed = true
        deps.quit()
      })
      .catch((err) => deps.log('ERROR', 'No se pudo preguntar antes de salir', err))
      .finally(() => { asking = false })
  }
}
