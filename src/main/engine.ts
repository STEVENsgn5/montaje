// Ventana oculta con el mismo compositor de la vista previa. Renderiza fotogramas y exporta aunque la app esté minimizada.
import { BrowserWindow, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { renameSync, rmSync, statSync } from 'node:fs'
import { open as openFileAsync, type FileHandle } from 'node:fs/promises'
import { promisify } from 'node:util'
import { EXPORT_PRESETS } from '@shared/presets'
import { projectDuration, transitionWindow } from '@shared/timeline'
import type { AudioClip, Project, VideoClip } from '@shared/types'
import { broadcast, startJob } from './bus'
import { log } from './log'
import { ffmpegPath, projectPath, shortId } from './paths'
import { writeFileSync } from 'node:fs'
import { getProject } from './store'
import { loadRenderer } from './windows'

const exec = promisify(execFile)
let win: BrowserWindow | null = null
let ready: Promise<void> | null = null
const pending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; onProgress?: (p: number) => void }>()
const files = new Map<string, FileHandle>()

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

// El motor escribe el video por partes; así un archivo grande no vive en memoria. Escritura asíncrona:
// con writeSync cada fragmento bloqueaba el proceso principal (y con él la depuración remota y el RPC).
ipcMain.handle('engine:open', async (_e, path: string) => {
  const handle = shortId()
  files.set(handle, await openFileAsync(path, 'w'))
  return handle
})
ipcMain.handle('engine:write', async (_e, handle: string, position: number, data: Uint8Array) => {
  const fh = files.get(handle)
  if (!fh) throw new Error('Archivo de exportación cerrado')
  await fh.write(data, 0, data.byteLength, position)
})
ipcMain.handle('engine:close', async (_e, handle: string) => {
  const fh = files.get(handle)
  files.delete(handle)
  await fh?.close().catch(() => undefined)
})

const READY_TIMEOUT_MS = 30_000
/** Un export se considera colgado si pasa tanto tiempo sin avanzar. */
export const EXPORT_STALL_MS = Number(process.env.RAWCUT_EXPORT_STALL_MS) || 120_000
const SHEET_TIMEOUT_MS = 90_000
const EXPORT_ATTEMPTS = 2

/** Cierra la ventana del motor, libera archivos abiertos y rechaza lo que estaba esperando. */
function resetEngine(reason: string) {
  const w = win
  win = null
  ready = null
  readyResolve = null
  for (const [handle, fh] of [...files]) { void fh.close().catch(() => undefined); files.delete(handle) }
  const err = new Error(reason)
  for (const [id, job] of [...pending]) { pending.delete(id); job.reject(err) }
  if (w && !w.isDestroyed()) { try { w.destroy() } catch { /* nada que hacer */ } }
}

function ensure(): Promise<void> {
  if (win && !win.isDestroyed() && ready) return ready
  const created = new Promise<void>((resolve) => { readyResolve = resolve })
  const timeout = new Promise<void>((_, reject) => setTimeout(() => reject(new Error('El motor de render no arrancó en 30 s')), READY_TIMEOUT_MS).unref?.())
  const w = new BrowserWindow({ show: false, width: 640, height: 360, webPreferences: { preload: preloadPath(), sandbox: false, backgroundThrottling: false, webSecurity: true, offscreen: false } })
  win = w
  w.webContents.setBackgroundThrottling(false)
  // Si el motor muere o se cierra, nada debe quedarse esperando para siempre.
  w.webContents.on('render-process-gone', (_e, d) => { log('ERROR', `El motor de render murió (${d.reason})`); if (win === w) resetEngine(`El motor de render se detuvo (${d.reason}).`) })
  w.on('closed', () => { if (win === w) resetEngine('El motor de render se cerró.') })
  loadRenderer(w, 'engine')
  const r = Promise.race([created, timeout]).catch((err) => { if (win === w) resetEngine(err.message); throw err })
  ready = r
  return r
}

let preloadPath: () => string = () => ''
export const configureEngine = (getPreload: () => string) => { preloadPath = getPreload }

async function request<T>(kind: string, payload: unknown, onProgress?: (p: number) => void, opts: { stallMs?: number } = {}): Promise<T> {
  await ensure()
  const id = shortId()
  const stallMs = opts.stallMs ?? SHEET_TIMEOUT_MS
  return new Promise<T>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        pending.delete(id)
        log('ERROR', `El motor no respondió a «${kind}» en ${Math.round(stallMs / 1000)} s sin avanzar; se reinicia`)
        reject(new Error(`El motor de render no avanzó en ${Math.round(stallMs / 1000)} s (${kind}); se reinició.`))
        resetEngine('El motor de render se reinició por falta de respuesta.')
      }, stallMs)
    }
    arm()
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v) },
      reject: (e) => { clearTimeout(timer); reject(e) },
      onProgress: (p) => { arm(); onProgress?.(p) }
    })
    try { win!.webContents.send('engine:request', { id, kind, payload }) } catch (err: any) { clearTimeout(timer); pending.delete(id); reject(err) }
  })
}

/** Renderiza instantes del timeline en una hoja JPEG con su tiempo. */
export async function renderTimelineSheet(project: Project, times: number[], width: number): Promise<Buffer> {
  const res = await request<Uint8Array>('sheet', { project, times, width })
  return Buffer.from(res)
}


// Solo se renderiza una exportación a la vez: las demás esperan su turno en vez de fallar.
let exportTail: Promise<unknown> = Promise.resolve()
let queued = 0
export const exportQueueLength = () => queued

export function exportProject(projectId: string, presetId: string, outPath: string): Promise<string> {
  const project = getProject(projectId)
  const duration = projectDuration(project)
  if (duration <= 0) return Promise.reject(new Error('El timeline está vacío'))
  const ahead = queued
  queued++
  const job = startJob('export', `Exportar ${project.name}`, projectId)
  if (ahead > 0) job.detail(`En cola (${ahead} exportación${ahead > 1 ? 'es' : ''} por delante)`)
  const run = exportTail.catch(() => undefined).then(() => runExport(projectId, presetId, outPath, job))
  exportTail = run.then(() => undefined, () => undefined).finally(() => { queued-- })
  return run
}

async function runExport(projectId: string, presetId: string, outPath: string, job: ReturnType<typeof startJob>): Promise<string> {
  const project = getProject(projectId) // el estado más reciente al llegar su turno
  const preset = EXPORT_PRESETS.find((p) => p.id === presetId) ?? EXPORT_PRESETS[0]
  const duration = projectDuration(project)
  const tmpVideo = projectPath(projectId, 'exports', `.${shortId()}.video.mp4`)
  try {
    if (duration <= 0) throw new Error('El timeline está vacío')
    let lastErr: Error | null = null
    for (let attempt = 1; attempt <= EXPORT_ATTEMPTS; attempt++) {
      try {
        job.detail(attempt === 1 ? 'Renderizando video' : `Renderizando video (reintento ${attempt}/${EXPORT_ATTEMPTS})`)
        await request('export', { project, preset, path: tmpVideo, duration }, (p) => job.progress(p * 0.92), { stallMs: EXPORT_STALL_MS })
        lastErr = null
        break
      } catch (err: any) {
        lastErr = err
        log('WARN', `Exportación «${project.name}» falló (intento ${attempt}/${EXPORT_ATTEMPTS})`, err)
        rmSync(tmpVideo, { force: true })
      }
    }
    if (lastErr) throw new Error(`La exportación falló tras ${EXPORT_ATTEMPTS} intentos: ${lastErr.message}`)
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

/** Fundido mínimo en los bordes de cada clip para evitar chasquidos en los cortes. */
const EDGE_FADE = 0.008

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

      // Fundido cruzado de audio: acompaña a la transición de video (mismo anclaje respecto al corte).
      const trans = (c as VideoClip).transitionIn
      const win = transitionWindow(c)
      const next = track.clips.find((n) => n !== c && n.type === 'video' && n.transitionIn && Math.abs(n.start - (c.start + c.duration)) < 0.05) as VideoClip | undefined
      const nextWin = next ? transitionWindow(next) : { pre: 0, post: 0 }
      const hasPrev = !!trans && track.clips.some((n) => n !== c && Math.abs(n.start + n.duration - c.start) < 0.05)
      const pre = hasPrev ? win.pre : 0
      // Cola del clip saliente: sigue sonando bajo la transición si hay material después de su salida.
      const srcEndBase = c.in + c.duration * c.speed
      const room = Math.max(0, (asset.duration - srcEndBase) / Math.max(1e-6, c.speed))
      const post = next ? Math.min(nextWin.post, room) : 0

      const srcStart = Math.max(0, c.in - pre * c.speed)
      const srcEnd = srcEndBase + post * c.speed
      const total = pre + c.duration + post
      const filters = [`atrim=start=${srcStart.toFixed(4)}:end=${srcEnd.toFixed(4)}`, 'asetpts=PTS-STARTPTS']
      let speed = c.speed
      while (speed > 2) { filters.push('atempo=2'); speed /= 2 }
      while (speed < 0.5) { filters.push('atempo=0.5'); speed /= 0.5 }
      if (Math.abs(speed - 1) > 1e-3) filters.push(`atempo=${speed.toFixed(4)}`)
      filters.push(`volume=${c.volume.toFixed(3)}`)
      for (const d of c.duck ?? []) {
        const r = 0.25
        filters.push(`volume='1+(${d.level.toFixed(3)}-1)*clip(min((t-${(d.start + pre - r).toFixed(3)})/${r},(${(d.end + pre + r).toFixed(3)}-t)/${r}),0,1)':eval=frame`)
      }
      const fin = c.audioFadeIn ?? (hasPrev && trans ? Math.min(trans.duration, total) : EDGE_FADE)
      const fout = c.audioFadeOut ?? (next?.transitionIn ? Math.min(next.transitionIn.duration, total) : EDGE_FADE)
      if (fin > 0) filters.push(`afade=t=in:st=0:d=${fin.toFixed(3)}`)
      if (fout > 0) filters.push(`afade=t=out:st=${Math.max(0, total - fout).toFixed(3)}:d=${fout.toFixed(3)}`)
      filters.push(`adelay=${Math.max(0, Math.round((c.start - pre) * 1000))}:all=1`)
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
