// Registro del proceso principal: ~/Library/Logs/RawCut/main.log (o <datos>/logs con MONTAJE_DATA).
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAX_BYTES = 1 << 20

let file: string | null = null

export function initLog(dir: string) {
  try {
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'main.log')
  } catch (err) {
    console.error('No se pudo abrir el registro:', err)
  }
}

export function formatEntry(level: 'INFO' | 'WARN' | 'ERROR', message: string, error?: unknown, at = new Date()): string {
  const detail = error === undefined ? '' : `\n  ${(error instanceof Error ? error.stack ?? error.message : typeof error === 'string' ? error : JSON.stringify(error)).replace(/\n/g, '\n  ')}`
  return `${at.toISOString()} ${level} ${message}${detail}\n`
}

/** Escribe de forma síncrona: la última línea debe quedar aunque el proceso se bloquee o muera después. */
export function log(level: 'INFO' | 'WARN' | 'ERROR', message: string, error?: unknown) {
  if (!file) return
  try {
    try { if (statSync(file).size > MAX_BYTES) renameSync(file, `${file}.old`) } catch { /* aún no existe */ }
    appendFileSync(file, formatEntry(level, message, error))
  } catch { /* el registro nunca debe tumbar la app */ }
}
