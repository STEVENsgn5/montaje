import { safeStorage } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings } from '@shared/types'
import { dataDir } from './paths'

interface Stored extends Omit<Settings, 'anthropicKeySet' | 'geminiKeySet'> {
  anthropicKey?: string
  geminiKey?: string
}

const DEFAULTS: Stored = {
  directorModel: 'claude-opus-5-5',
  workerModel: 'claude-sonnet-5-5',
  fastModel: 'claude-haiku-5-5',
  imageModel: 'gemini-2.5-flash-image',
  maxBudgetUsd: 3,
  locale: 'es-CO',
  planFirst: true,
  mcpEnabled: true,
  mcpPort: 3950
}

const file = () => join(dataDir(), 'settings.json')

function read(): Stored {
  if (!existsSync(file())) return { ...DEFAULTS }
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) } } catch { return { ...DEFAULTS } }
}

export function getSettings(): Settings {
  const { anthropicKey, geminiKey, ...rest } = read()
  return { ...rest, anthropicKeySet: !!anthropicKey, geminiKeySet: !!geminiKey }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  const { anthropicKeySet: _a, geminiKeySet: _b, ...clean } = patch
  writeFileSync(file(), JSON.stringify({ ...read(), ...clean }, null, 2))
  return getSettings()
}

/** Las claves se guardan cifradas con el llavero de macOS; nunca vuelven a la interfaz. */
export function setSecret(name: 'anthropicKey' | 'geminiKey', value: string | null): Settings {
  const current = read()
  if (value) current[name] = safeStorage.encryptString(value).toString('base64')
  else delete current[name]
  writeFileSync(file(), JSON.stringify(current, null, 2), { mode: 0o600 })
  return getSettings()
}

export function getSecret(name: 'anthropicKey' | 'geminiKey'): string | undefined {
  const raw = read()[name]
  if (!raw) return undefined
  try { return safeStorage.decryptString(Buffer.from(raw, 'base64')) } catch { return undefined }
}
