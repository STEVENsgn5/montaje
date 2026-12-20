import { app } from 'electron'
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'

export const dataDir = (): string => app.getPath('userData')
export const projectsDir = (): string => join(dataDir(), 'projects')
export const projectDir = (id: string): string => {
  if (!/^[A-Za-z0-9_-]+$/.test(String(id))) throw new Error(`Id de proyecto no válido: ${id}`)
  return join(projectsDir(), id)
}

export function projectPath(id: string, ...parts: string[]): string {
  const target = join(projectDir(id), ...parts)
  mkdirSync(parts.length > 1 ? join(projectDir(id), ...parts.slice(0, -1)) : projectDir(id), { recursive: true })
  return target
}

const unpacked = (p: string) => p.replace('app.asar', 'app.asar.unpacked')

export const ffmpegPath = (): string => unpacked(ffmpegStatic as unknown as string)
export const nativePath = (): string => unpacked(join(app.getAppPath(), 'resources', 'bin', 'montaje-native'))
export const resourcePath = (name: string): string => join(app.getAppPath(), 'resources', name)

export function claudeExecutable(): string | undefined {
  // En la app empaquetada el binario del SDK vive fuera del asar.
  if (!app.isPackaged) return undefined
  return unpacked(join(app.getAppPath(), 'node_modules', '@anthropic-ai', 'claude-agent-sdk-darwin-arm64', 'claude'))
}

export const shortId = (): string => randomBytes(5).toString('base64url').replace(/[-_]/g, 'x').slice(0, 7).toLowerCase()
