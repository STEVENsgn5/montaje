import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initLog, log } from '../src/main/log'
import { RPC_TIMEOUT_MS, withTimeout } from '../src/shared/rpc'

const never = () => new Promise<string>(() => undefined)

describe('tiempo límite del RPC', () => {
  afterEach(() => { vi.useRealTimers() })

  it('falla con un mensaje claro si el proceso principal no responde', async () => {
    vi.useFakeTimers()
    const call = expect(withTimeout('projects.list', never())).rejects.toThrow(/«projects\.list» en 30 s.*main\.log/)
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS)
    await call
  })

  it('no limita las operaciones largas', async () => {
    vi.useFakeTimers()
    const done = vi.fn()
    void withTimeout('export.to', never()).then(done, done)
    await vi.advanceTimersByTimeAsync(RPC_TIMEOUT_MS * 100)
    expect(done).not.toHaveBeenCalled()
  })

  it('entrega la respuesta y los errores originales', async () => {
    await expect(withTimeout('projects.list', Promise.resolve('ok'))).resolves.toBe('ok')
    await expect(withTimeout('projects.list', Promise.reject(new Error('No existe')))).rejects.toThrow('No existe')
  })
})

describe('registro del proceso principal', () => {
  it('escribe el mensaje con el detalle del error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rawcut-log-'))
    initLog(dir)
    log('ERROR', 'Falló «projects.open»', new Error('No existe el proyecto x'))
    const text = readFileSync(join(dir, 'main.log'), 'utf8')
    expect(text).toMatch(/ERROR Falló «projects\.open»\n {2}Error: No existe el proyecto x\n/)
    rmSync(dir, { recursive: true, force: true })
  })
})
