import { describe, expect, it, vi } from 'vitest'
import { createQuitGuard } from '../src/main/quit'

function setup(busy: number) {
  let answer!: (yes: boolean) => void
  const deps = {
    busy: () => busy,
    confirm: vi.fn(() => new Promise<boolean>((r) => { answer = r })),
    flush: vi.fn(),
    quit: vi.fn(),
    log: vi.fn()
  }
  const guard = createQuitGuard(deps)
  const request = () => { const event = { preventDefault: vi.fn() }; guard(event); return event.preventDefault }
  const reply = async (yes: boolean) => { answer(yes); await new Promise((r) => setTimeout(r)) }
  return { deps, request, reply }
}

describe('salir de la app', () => {
  it('sin trabajos sale sin preguntar y guarda', () => {
    const { deps, request } = setup(0)
    expect(request()).not.toHaveBeenCalled()
    expect(deps.confirm).not.toHaveBeenCalled()
    expect(deps.flush).toHaveBeenCalled()
  })

  it('con trabajos no bloquea y pregunta una sola vez', () => {
    const { deps, request } = setup(2)
    expect(request()).toHaveBeenCalled()
    expect(request()).toHaveBeenCalled()
    expect(deps.confirm).toHaveBeenCalledTimes(1)
    expect(deps.quit).not.toHaveBeenCalled()
  })

  it('«Seguir trabajando» no sale y permite volver a preguntar', async () => {
    const { deps, request, reply } = setup(1)
    request()
    await reply(false)
    expect(deps.quit).not.toHaveBeenCalled()
    request()
    expect(deps.confirm).toHaveBeenCalledTimes(2)
  })

  it('«Salir» cierra aunque sigan los trabajos', async () => {
    const { deps, request, reply } = setup(1)
    request()
    await reply(true)
    expect(deps.quit).toHaveBeenCalled()
    expect(request()).not.toHaveBeenCalled()
    expect(deps.flush).toHaveBeenCalled()
  })
})
