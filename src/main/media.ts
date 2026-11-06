// Importación y análisis de medios con FFmpeg y el binario nativo.
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'
import { refineWords } from '@shared/timeline'
import type { Asset, AssetData, Project, TranscriptWord } from '@shared/types'
import { startJob } from './bus'
import { runNative } from './native'
import { ffmpegPath, projectPath, shortId } from './paths'
import { getSettings } from './settings'
import { apply, getProject } from './store'

const exec = promisify(execFile)

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.heic', '.tiff', '.bmp'])
const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.aiff', '.aif'])

async function ffmpegInfo(path: string): Promise<string> {
  // ffmpeg -i sin salida termina con error, pero imprime los metadatos en stderr.
  try {
    await exec(ffmpegPath(), ['-hide_banner', '-i', path], { maxBuffer: 1 << 22 })
    return ''
  } catch (err: any) {
    return String(err.stderr ?? '')
  }
}

export async function probe(path: string): Promise<Omit<Asset, 'id' | 'origin' | 'analysis'>> {
  const name = basename(path)
  const ext = extname(path).toLowerCase()
  const info = await ffmpegInfo(path)
  const durationMatch = info.match(/Duration: (\d+):(\d+):([\d.]+)/)
  const duration = durationMatch ? +durationMatch[1] * 3600 + +durationMatch[2] * 60 + +durationMatch[3] : 0
  const video = info.match(/Stream #.*Video: ([^,\s]+).*?(\d{2,5})x(\d{2,5})/)
  const hasAttachedPic = /attached pic/.test(info)
  const fpsMatch = info.match(/([\d.]+) fps/) ?? info.match(/([\d.]+) tbr/)
  const rotation = info.match(/rotation of (-?[\d.]+) degrees/)
  const hasAudio = /Stream #.*Audio:/.test(info)
  if (!video && !hasAudio) throw new Error(`No se pudo leer ${name}. Formato no compatible.`)

  let kind: Asset['kind'] = 'video'
  if (IMAGE_EXT.has(ext)) kind = 'image'
  else if (AUDIO_EXT.has(ext) || !video || hasAttachedPic) kind = 'audio'

  let width = video ? +video[2] : 0
  let height = video ? +video[3] : 0
  const rot = rotation ? Math.abs(Math.round(+rotation[1])) % 180 : 0
  if (rot === 90) [width, height] = [height, width]
  return {
    kind, name, path, duration: kind === 'image' ? 0 : duration, width, height,
    fps: fpsMatch ? +fpsMatch[1] : 30, rotation: rotation ? +rotation[1] : 0, hasAudio, codec: video?.[1]
  }
}

export async function importMedia(projectId: string, paths: string[], author = 'Tú'): Promise<Asset[]> {
  const out: Asset[] = []
  for (const path of paths) {
    const data = await probe(path)
    const asset: Asset = { ...data, id: shortId(), origin: 'import', analysis: { status: 'none' } }
    apply(projectId, [{ op: 'add_asset', args: { asset } }], { author, label: `Importar ${asset.name}` })
    out.push(asset)
    if (asset.kind !== 'image') void analyze(projectId, asset.id).catch(() => undefined)
  }
  return out
}

const running = new Map<string, Promise<void>>()

/** Lanza (o reutiliza) el análisis de un medio y espera a que termine. */
export function analyze(projectId: string, assetId: string, force = false): Promise<void> {
  const key = `${projectId}:${assetId}`
  const current = running.get(key)
  if (current) return current
  const project = getProject(projectId)
  const asset = project.assets.find((a) => a.id === assetId)
  if (!asset) return Promise.reject(new Error(`No existe el medio ${assetId}`))
  if (!force && asset.analysis.status === 'ready') return Promise.resolve()
  const promise = runAnalysis(projectId, asset).finally(() => running.delete(key))
  running.set(key, promise)
  return promise
}

async function runAnalysis(projectId: string, asset: Asset) {
  const job = startJob('analysis', `Analizar ${asset.name}`, projectId)
  const patch = (analysis: Asset['analysis']) => apply(projectId, [{ op: 'update_asset', args: { assetId: asset.id, patch: { analysis } } }], { author: 'Sistema', label: 'Análisis', silent: true })
  patch({ status: 'running' })
  try {
    if (asset.kind === 'video') {
      job.detail('Generando miniaturas')
      await makeThumbs(projectId, asset)
    }
    const data: AssetData = { silences: [], scenes: [], peaksPerSecond: 50 }
    if (asset.hasAudio) {
      job.detail('Leyendo audio')
      const audio = await analyzeAudio(projectId, asset, (p) => job.progress(p * 0.25))
      data.silences = audio.silences
      data.loudness = audio.loudness
    }
    if (asset.kind === 'video') {
      job.detail('Detectando escenas')
      data.scenes = await detectScenes(asset, (p) => job.progress(0.25 + p * 0.35))
    }
    writeFileSync(projectPath(projectId, 'analysis', `${asset.id}.json`), JSON.stringify(data))

    let words: TranscriptWord[] = []
    let language: string | undefined
    let transcriptionError: string | undefined
    if (asset.hasAudio) {
      job.detail('Transcribiendo en este Mac')
      try {
        const res = await transcribe(asset, (p) => job.progress(0.6 + p * 0.4))
        words = refineWords(res.words, data.silences)
        language = res.locale
        writeFileSync(projectPath(projectId, 'transcripts', `${asset.id}.json`), JSON.stringify(words))
      } catch (err: any) {
        transcriptionError = err.message
      }
    }
    patch({
      status: 'ready', words: words.length, language, silences: data.silences.length, scenes: data.scenes.length, loudness: data.loudness,
      ...(transcriptionError ? { error: `Sin transcripción: ${transcriptionError}` } : {})
    })
    job.done()
  } catch (err: any) {
    patch({ status: 'error', error: err.message })
    job.fail(err.message)
    throw err
  }
}

async function makeThumbs(projectId: string, asset: Asset) {
  const every = Math.max(1, Math.ceil(asset.duration / 240))
  const count = Math.max(1, Math.ceil(asset.duration / every))
  const cols = 20
  const rows = Math.max(1, Math.ceil(count / cols))
  const h = 72
  const w = Math.max(2, Math.round((h * (asset.width / Math.max(1, asset.height))) / 2) * 2)
  const out = projectPath(projectId, 'thumbs', `${asset.id}.jpg`)
  await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', asset.path, '-vf', `fps=1/${every},scale=${w}:${h},tile=${cols}x${rows}`, '-frames:v', '1', '-q:v', '5', out], { maxBuffer: 1 << 22 })
  writeFileSync(projectPath(projectId, 'thumbs', `${asset.id}.json`), JSON.stringify({ every, cols, rows, w, h, count }))
  await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', String(Math.min(asset.duration * 0.15, 8)), '-i', asset.path, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', projectPath(projectId, 'thumbs', `${asset.id}-cover.jpg`)], { maxBuffer: 1 << 22 })
}

/** Decodifica a PCM una sola vez para calcular forma de onda, silencios y nivel. */
function analyzeAudio(projectId: string, asset: Asset, onProgress: (p: number) => void): Promise<{ silences: { s: number; e: number }[]; loudness: number }> {
  return new Promise((resolve, reject) => {
    const rate = 8000
    const proc = spawn(ffmpegPath(), ['-loglevel', 'error', '-i', asset.path, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', 'pipe:1'])
    const windowSize = rate / 50
    const peaks: number[] = []
    const rms: number[] = []
    let peak = 0
    let sum = 0
    let n = 0
    let leftover: Buffer = Buffer.alloc(0)
    proc.stdout.on('data', (chunk: Buffer) => {
      const buf = leftover.length ? Buffer.concat([leftover, chunk]) : chunk
      const usable = buf.length - (buf.length % 2)
      for (let i = 0; i < usable; i += 2) {
        const v = Math.abs(buf.readInt16LE(i)) / 32768
        if (v > peak) peak = v
        sum += v * v
        n++
        if (n >= windowSize) {
          peaks.push(peak)
          rms.push(Math.sqrt(sum / n))
          peak = 0
          sum = 0
          n = 0
        }
      }
      leftover = buf.subarray(usable)
      if (asset.duration) onProgress(Math.min(1, peaks.length / 50 / asset.duration))
    })
    let stderr = ''
    proc.stderr.on('data', (d) => { stderr += d })
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code !== 0 && !peaks.length) return reject(new Error(stderr || 'No se pudo leer el audio'))
      const bytes = Buffer.from(peaks.map((p) => Math.min(255, Math.round(Math.sqrt(p) * 255))))
      writeFileSync(projectPath(projectId, 'peaks', `${asset.id}.bin`), bytes)

      const db = rms.map((v) => (v > 1e-5 ? 20 * Math.log10(v) : -100))
      const sorted = [...db].sort((a, b) => a - b)
      const speech = sorted[Math.floor(sorted.length * 0.9)] ?? -20
      const threshold = Math.max(-55, Math.min(-28, speech - 22))
      const silences: { s: number; e: number }[] = []
      let begin = -1
      for (let i = 0; i <= db.length; i++) {
        const quiet = i < db.length && db[i] < threshold
        if (quiet && begin < 0) begin = i
        if (!quiet && begin >= 0) {
          if ((i - begin) / 50 >= 0.3) silences.push({ s: +(begin / 50).toFixed(3), e: +(i / 50).toFixed(3) })
          begin = -1
        }
      }
      resolve({ silences, loudness: +speech.toFixed(1) })
    })
  })
}

function detectScenes(asset: Asset, onProgress: (p: number) => void): Promise<number[]> {
  return new Promise((resolve) => {
    const proc = spawn(ffmpegPath(), ['-hide_banner', '-i', asset.path, '-vf', "scale=320:-2,select='gt(scene,0.32)',showinfo", '-an', '-f', 'null', '-'])
    const scenes: number[] = []
    let buffer = ''
    proc.stderr.on('data', (d) => {
      buffer += d
      const lines = buffer.split(/[\n\r]/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const pts = line.match(/pts_time:([\d.]+)/)
        if (pts) scenes.push(+(+pts[1]).toFixed(3))
        const time = line.match(/time=(\d+):(\d+):([\d.]+)/)
        if (time && asset.duration) onProgress(Math.min(1, (+time[1] * 3600 + +time[2] * 60 + +time[3]) / asset.duration))
      }
    })
    proc.on('close', () => resolve(scenes))
    proc.on('error', () => resolve([]))
  })
}

async function transcribe(asset: Asset, onProgress: (p: number) => void): Promise<{ words: TranscriptWord[]; locale: string }> {
  const dir = join(tmpdir(), `montaje-${shortId()}`)
  mkdirSync(dir, { recursive: true })
  const wav = join(dir, 'audio.wav')
  try {
    await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', asset.path, '-vn', '-ac', '1', '-ar', '16000', wav], { maxBuffer: 1 << 22 })
    const res = await runNative<{ words: TranscriptWord[]; locale: string }>('transcribe', [wav, '--locale', getSettings().locale], onProgress)
    const words = res.words
      .map((w) => ({ w: w.w, s: +w.s.toFixed(3), e: +w.e.toFixed(3) }))
      .sort((a, b) => a.s - b.s)
    return { words, locale: res.locale }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function readTranscript(projectId: string, assetId: string): TranscriptWord[] | null {
  const file = projectPath(projectId, 'transcripts', `${assetId}.json`)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function readAssetData(projectId: string, assetId: string): AssetData | null {
  const file = projectPath(projectId, 'analysis', `${assetId}.json`)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function allTranscripts(project: Project): Record<string, TranscriptWord[]> {
  const out: Record<string, TranscriptWord[]> = {}
  for (const a of project.assets) {
    const words = readTranscript(project.id, a.id)
    if (words) out[a.id] = words
  }
  return out
}

/** Hoja de fotogramas con el tiempo impreso. Claude "ve" el material por una fracción del costo de video. */
export async function contactSheet(path: string, times: number[], width = 320, cols = 4): Promise<Buffer> {
  const dir = join(tmpdir(), `montaje-${shortId()}`)
  mkdirSync(dir, { recursive: true })
  try {
    const font = '/System/Library/Fonts/Helvetica.ttc'
    const frames = await Promise.all(times.map(async (t, i) => {
      const file = join(dir, `${i}.jpg`)
      const stamp = `${Math.floor(t / 60)}\\:${String((t % 60).toFixed(1)).padStart(4, '0')}`
      const filter = `scale=${width}:-2,drawtext=fontfile=${font}:text='${stamp}':x=6:y=h-th-6:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=4`
      await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', t.toFixed(3), '-i', path, '-frames:v', '1', '-vf', filter, '-q:v', '5', file], { maxBuffer: 1 << 20 })
      return existsSync(file) ? file : null
    }))
    const list = frames.filter(Boolean) as string[]
    if (!list.length) throw new Error('No se pudo extraer ningún fotograma')
    if (list.length === 1) return readFileSync(list[0])
    const out = join(dir, 'sheet.jpg')
    const layout = list.map((_, i) => {
      const c = i % cols
      const r = Math.floor(i / cols)
      const x = c === 0 ? '0' : Array.from({ length: c }, (_, k) => `w${k}`).join('+')
      const y = r === 0 ? '0' : Array.from({ length: r }, (_, k) => `h${k * cols}`).join('+')
      return `${x}_${y}`
    }).join('|')
    await exec(ffmpegPath(), ['-y', '-loglevel', 'error', ...list.flatMap((f) => ['-i', f]), '-filter_complex', `xstack=inputs=${list.length}:layout=${layout}:fill=black`, '-q:v', '4', out], { maxBuffer: 1 << 20 })
    return readFileSync(out)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
