// Ventana oculta con el mismo compositor de la vista previa. Renderiza fotogramas y exporta aunque la app esté minimizada.
import { BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { closeSync, openSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { promisify } from 'node:util'
import { EXPORT_PRESETS } from '@shared/presets'
import { projectDuration } from '@shared/timeline'
import type { AudioClip, Project, VideoClip } from '@shared/types'
import { broadcast, startJob } from './bus'
import { ffmpegPath, projectPath, shortId } from './paths'
import { writeFileSync } from 'node:fs'
import { getProject } from './store'
import { loadRenderer } from './windows'

const exec = promisify(execFile)
let win: BrowserWindow | null = null
let ready: Promise<void> | null = null
const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }>()
const files = new Map<string, number>()

ipcMain.on('engine:ready', () => readyResolve?.())
let readyResolve: (() => void) | null = null

ipcMain.on('engine:reply', (_e, { id, result, error }) => {
  const job = pending.get(id)
  if (!job) return
  pending.delete(id)
  if (error) job.reject(new Error(error))
  else job.resolve(result)
})
ipcMain.on('engine:progress', (_e, { id, progress }) => pending.get(id)?.onProgress?.(progress))

// El motor escribe el video por partes; así un archivo grande no vive en memoria.
ipcMain.handle('engine:open', (_e, path: string) => {
  const handle = shortId()
  files.set(handle, openSync(path, 'w'))
  return handle
})
ipcMain.handle('engine:write', (_e, handle: string, position: number, data: Uint8Array) => {
  writeSync(files.get(handle)!, data, 0, data.byteLength, position)
})
ipcMain.handle('engine:close', (_e, handle: string) => {
  const fd = files.get(handle)
  if (fd !== undefined) closeSync(fd)
  files.delete(handle)
})

function ensure(): Promise<void> {
  if (win && !win.isDestroyed() && ready) return ready
  ready = new Promise((resolve) => { readyResolve = resolve })
  win = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { preload: preloadPath(), sandbox: false, backgroundThrottling: false, webSecurity: true, offscreen: false } })
  win.webContents.setBackgroundThrottling(false)
  loadRenderer(win, 'engine')
  return ready
}

let preloadPath: () => string = () => ''
export const configureEngine = (getPreload: () => string) => { preloadPath = getPreload }

async function request<T>(kind: string, payload: unknown, onProgress?: (p: number) => void): Promise<T> {
  await ensure()
  const id = shortId()
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    win!.webContents.send('engine:request', { id, kind, payload })
  })
}

/** Renderiza instantes del timeline en una hoja JPEG con su tiempo. */
export async function renderTimelineSheet(project: Project, times: number[], width: number): Promise<Buffer> {
  const res = await request<Uint8Array>('sheet', { project, times, width })
  return Buffer.from(res)
}


export async function exportProject(projectId: string, presetId: string, outPath: string): Promise<string> {
  const project = getProject(projectId)
  const preset = EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0]
  const duration = projectDuration(project)
  if (duration <= 0) throw new Error('El timeline está vacío')
  const job = startJob('export', `Exportar ${project.name}`, projectId)
  const tmpVideo = projectPath(projectId, 'exports', `.${shortId()}.video.mp4`)
  try {
    job.detail('Renderizando video')
    await request('export', { project, preset, path: tmpVideo, duration }, (p) => job.progress(p * 0.92))
    job.detail('Mezclando audio')
    await muxAudio(project, tmpVideo, outPath, duration, preset.audioBitrate)
    job.done(outPath)
    broadcast('export:done', { projectId, outPath })
    return outPath
  } catch (err: any) {
    job.fail(err.message)
    throw err
  } finally {
    rmSync(tmpVideo, { force: true })
  }
}

export function buildAudioGraph(project: Project): { inputs: string[]; graph: string; mix: boolean } {
  const inputs: string[] = []
  const inputIndex = (path: string) => {
    let i = inputs.indexOf(path)
    if (i < 0) { inputs.push(path); i = inputs.length - 1 }
    return i
  }
  const chains: string[] = []
  const labels: string[] = []
  for (const track of project.tracks) {
    if (track.muted || track.kind === 'text') continue
    for (const clip of track.clips) {
      if ((clip.type !== 'video' && clip.type !== 'audio') || clip.disabled) continue
      const c = clip as VideoClip | AudioClip
      const asset = project.assets.find((a) => a.id === c.assetId)
      if (!asset?.hasAudio || c.volume <= 0) continue
      const label = `a${labels.length}`
      const srcEnd = c.in + c.duration * c.speed
      const filters = [`atrim=start=${c.in.toFixed(4)}:end=${srcEnd.toFixed(4)}`, 'asetpts=PTS-STARTPTS']
      let speed = c.speed
      while (speed > 2) { filters.push('atempo=2'); speed /= 2 }
      while (speed < 0.5) { filters.push('atempo=0.5'); speed /= 0.5 }
      if (Math.abs(speed - 1) > 1e-3) filters.push(`atempo=${speed.toFixed(4)}`)
      filters.push(`volume=${c.volume.toFixed(3)}`)
      for (const d of c.duck ?? []) {
        const r = 0.25
        filters.push(`volume='1+(${d.level.toFixed(3)}-1)*clip(min((t-${(d.start - r).toFixed(3)})/${r},(${(d.end + r).toFixed(3)}-t)/${r}),0,1)':eval=frame`)
      }
      if (c.audioFadeIn) filters.push(`afade=t=in:st=0:d=${c.audioFadeIn.toFixed(3)}`)
      if (c.audioFadeOut) filters.push(`afade=t=out:st=${(c.duration - c.audioFadeOut).toFixed(3)}:d=${c.audioFadeOut.toFixed(3)}`)
      filters.push(`adelay=${Math.round(c.start * 1000)}:all=1`)
      chains.push(`[${inputIndex(asset.path)}:a]${filters.join(',')}[${label}]`)
      labels.push(`[${label}]`)
    }
  }
  if (!labels.length) return { inputs: [], graph: '', mix: false }
  const mix = `${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0,aformat=sample_rates=48000:channel_layouts=stereo,alimiter=limit=0.98[mix]`
  return { inputs, graph: [...chains, mix].join(';\n'), mix: true }
}

async function muxAudio(project: Project, video: string, outPath: string, duration: number, bitrate: string) {
  const { inputs, graph, mix } = buildAudioGraph(project)
  const tmp = `${outPath}.${shortId()}.tmp.mp4`
  if (!mix) {
    await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', video, '-c', 'copy', '-movflags', '+faststart', tmp], { maxBuffer: 1 << 24 })
  } else {
    const script = projectPath(project.id, 'exports', `.${shortId()}.graph`)
    writeFileSync(script, graph)
    try {
      await exec(ffmpegPath(), [
        '-y', '-loglevel', 'error', ...inputs.flatMap((p) => ['-i', p]), '-i', video, '-filter_complex_script', script,
        '-map', `${inputs.length}:v:0`, '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', bitrate, '-t', duration.toFixed(3), '-movflags', '+faststart', tmp
      ], { maxBuffer: 1 << 24 })
    } finally {
      rmSync(script, { force: true })
    }
  }
  if (statSync(tmp).size === 0) throw new Error('La exportación quedó vacía')
  renameSync(tmp, outPath)
}

/** Mide la sonoridad de la mezcla actual en LUFS. */
export async function measureLoudness(project: Project): Promise<number | null> {
  const { inputs, graph, mix } = buildAudioGraph(project)
  if (!mix) return null
  const script = projectPath(project.id, 'exports', `.${shortId()}.graph`)
  writeFileSync(script, `${graph};\n[mix]ebur128=framelog=quiet[out]`)
  try {
    const res = await exec(ffmpegPath(), ['-hide_banner', '-nostats', ...inputs.flatMap((p) => ['-i', p]), '-filter_complex_script', script, '-map', '[out]', '-f', 'null', '-'], { maxBuffer: 1 << 24 })
    // ebur128 también imprime valores parciales; el resumen final es el último.
    const match = [...String(res.stderr).matchAll(/I:\s+(-?[\d.]+) LUFS/g)].pop()
    return match ? +match[1] : null
  } finally {
    rmSync(script, { force: true })
  }
}
