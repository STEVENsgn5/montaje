// Videos animados: cada escena es una página HTML que RawCut graba cuadro a cuadro con su propio reloj.
import { app, BrowserWindow, protocol } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join, normalize, sep } from 'node:path'
import { promisify } from 'node:util'
import type { AnimFormat, AnimScene, Asset, Format, Project } from '@shared/types'
import { startJob } from './bus'
import { analyze, probe } from './media'
import { ffmpegPath, projectDir, shortId } from './paths'
import { apply, getProject } from './store'

const exec = promisify(execFile)
const unpacked = (p: string) => p.replace('app.asar', 'app.asar.unpacked')
const animRoot = () => unpacked(join(app.getAppPath(), 'resources', 'anim'))
const moduleRoot = (pkg: string) => join(app.getAppPath(), 'node_modules', pkg)
export const sceneDir = (projectId: string, sceneId: string) => {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(String(sceneId))) throw new Error(`Id de escena no válido: ${sceneId}`)
  return join(projectDir(projectId), 'animations', sceneId)
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'
}

/** Traduce anim://runtime/..., anim://kit/<formato>/... y anim://p/<proyecto>/<escena>/... a archivos, sin salir de cada raíz. */
function resolveAnimUrl(url: URL): string | null {
  const rest = decodeURIComponent(url.pathname).replace(/^\/+/, '')
  let base: string
  let rel = rest
  if (url.hostname === 'runtime') {
    if (rest === 'gsap.min.js') return join(moduleRoot('gsap'), 'dist', 'gsap.min.js')
    if (rest.startsWith('three/')) { base = join(moduleRoot('three'), 'build'); rel = rest.slice('three/'.length) }
    else if (rest.startsWith('three-addons/')) { base = join(moduleRoot('three'), 'examples', 'jsm'); rel = rest.slice('three-addons/'.length) }
    else if (rest.startsWith('fonts/')) { base = join(animRoot(), 'fonts'); rel = rest.slice('fonts/'.length) }
    else base = join(animRoot(), 'runtime')
  } else if (url.hostname === 'kit') {
    const [formatId, ...parts] = rest.split('/')
    base = join(animRoot(), 'formats', formatId, 'kit')
    rel = parts.join('/')
  } else if (url.hostname === 'p') {
    const [projectId, ...parts] = rest.split('/')
    base = join(projectDir(projectId), 'animations')
    rel = parts.join('/')
  } else return null
  const full = normalize(join(base, rel))
  return full.startsWith(normalize(base) + sep) ? full : null
}

export function registerAnimProtocol() {
  protocol.handle('anim', async (request) => {
    const path = resolveAnimUrl(new URL(request.url))
    const type = path ? MIME[extname(path).toLowerCase()] : undefined
    if (!path || !type || !existsSync(path)) return new Response('No encontrado', { status: 404 })
    return new Response(readFileSync(path), { headers: { 'content-type': type, 'access-control-allow-origin': '*', 'cache-control': 'no-cache' } })
  })
}

export function listAnimFormats(): AnimFormat[] {
  const dir = join(animRoot(), 'formats')
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap((id) => {
    try {
      const base = join(dir, id)
      const meta = JSON.parse(readFileSync(join(base, 'format.json'), 'utf8'))
      const skill = existsSync(join(base, 'SKILL.md')) ? readFileSync(join(base, 'SKILL.md'), 'utf8') : ''
      const exampleMeta = existsSync(join(base, 'example.json')) ? JSON.parse(readFileSync(join(base, 'example.json'), 'utf8')) : null
      const example = exampleMeta && existsSync(join(base, 'example.mp4'))
        ? { ...exampleMeta, path: join(base, 'example.mp4'), posterPath: existsSync(join(base, 'example.jpg')) ? join(base, 'example.jpg') : undefined }
        : undefined
      return [{ ...meta, skill, example } as AnimFormat]
    } catch { return [] }
  }).sort((a, b) => (a.category === b.category ? 0 : a.category === '2D' ? -1 : 1))
}

export const getAnimFormat = (id?: string) => listAnimFormats().find((f) => f.id === id)

const RUNTIME_GUIDE = `## Reglas del entorno RawCut (obligatorias)
- Cada escena es un HTML completo. Carga, en este orden: el kit.css del formato, anim://runtime/gsap.min.js, anim://runtime/rawcut.js y el kit.js del formato.
- El tiempo no corre solo: RawCut graba cada fotograma con RawCut.seek(t).
  - Toda animación va en una línea de tiempo registrada: const tl = RawCut.timeline(gsap.timeline()).
  - O en una función registrada con RawCut.onFrame((t) => ...), que recibe los segundos.
- Prohibido: gsap.to suelto fuera de una línea de tiempo, animaciones o transiciones CSS, setTimeout, setInterval y Math.random. Para azar usa RawCut.random(), que tiene semilla.
- Fija la duración con RawCut.setDuration(segundos) al principio del script: de 3 a 9 s por escena.
- Si hay voz, RawCut alarga la escena para que la cubra. Por eso, lo que sale al final se programa en RawCut.duration - 0.6 (léelo después de setDuration), nunca en un segundo fijo. Si no, la pantalla queda vacía mientras la voz sigue.
- Tamaños: usa calc(var(--u) * n). 1u es el 1 % del lado corto, así sirve igual en 9:16, 16:9 y 1:1.
- Orientación: lee RawCut.aspect ('tall', 'wide' o 'square') o usa [data-aspect="tall"] en CSS.
- No cargues nada de internet. Solo anim://runtime, anim://kit y archivos dentro de la carpeta de la escena.
- Texto en pantalla corto: una idea por escena. Emojis permitidos como íconos.`

/** Guía completa para escribir escenas en un formato: reglas, API del kit y una escena de ejemplo. */
export function formatGuide(formatId: string): string {
  const format = getAnimFormat(formatId)
  if (!format) throw new Error(`No existe el formato animado ${formatId}`)
  const base = join(animRoot(), 'formats', formatId)
  const kitFiles = readdirSync(join(base, 'kit')).filter((f) => /\.(js|css)$/.test(f))
  const kit = kitFiles.map((f) => `### kit/${f} (se carga como anim://kit/${formatId}/${f})\n\`\`\`${f.endsWith('css') ? 'css' : 'js'}\n${readFileSync(join(base, 'kit', f), 'utf8')}\n\`\`\``).join('\n\n')
  const sampleId = format.template[1]?.id ?? format.template[0].id
  const sample = readFileSync(join(base, 'template', `${sampleId}.html`), 'utf8')
  return `# Formato: ${format.name}\n${format.skill}\n\n${RUNTIME_GUIDE}\n\n## Kit del formato\n${kit}\n\n## Escena de ejemplo (plantilla)\n\`\`\`html\n${sample}\n\`\`\``
}

export function readSceneHtml(projectId: string, sceneId: string): string {
  const file = join(sceneDir(projectId, sceneId), 'index.html')
  if (!existsSync(file)) throw new Error(`La escena ${sceneId} no tiene HTML todavía`)
  return readFileSync(file, 'utf8')
}

export function writeSceneHtml(projectId: string, sceneId: string, html: string) {
  if (!html.includes('anim://runtime/rawcut.js')) throw new Error('La escena debe cargar anim://runtime/rawcut.js')
  if (!/RawCut\.(timeline|onFrame)\(/.test(html)) throw new Error('La escena debe registrar su animación con RawCut.timeline(...) o RawCut.onFrame(...)')
  if (/Math\.random\(|setTimeout\(|setInterval\(/.test(html)) throw new Error('La escena usa Math.random, setTimeout o setInterval. Usa RawCut.random() y la línea de tiempo: el video debe salir igual en cada render.')
  if (/https?:\/\//.test(html.replace(/http:\/\/www\.w3\.org\/[^"' ]*/g, ''))) throw new Error('La escena no puede cargar nada de internet')
  mkdirSync(sceneDir(projectId, sceneId), { recursive: true })
  writeFileSync(join(sceneDir(projectId, sceneId), 'index.html'), html)
}

class SceneError extends Error {}

/** Graba una escena a MP4 avanzando su reloj fotograma a fotograma en una ventana invisible. */
async function captureScene(projectId: string, sceneId: string, format: Format, minDuration: number | undefined, onProgress: (p: number) => void) {
  const W = Math.round(format.width / 2) * 2
  const H = Math.round(format.height / 2) * 2
  const fps = format.fps
  const win = new BrowserWindow({
    show: false, width: W, height: H, useContentSize: true, enableLargerThanScreen: true, frame: false,
    webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  win.webContents.setFrameRate(120)
  const errors: string[] = []
  win.webContents.on('console-message', (event: any, level?: any, message?: any) => {
    const lvl = event?.level ?? level
    const text = event?.message ?? message
    if (lvl === 'error' || lvl === 3) errors.push(String(text))
  })
  try {
    const query = `w=${W}&h=${H}&fps=${fps}${minDuration ? `&minDuration=${minDuration.toFixed(2)}` : ''}`
    try {
      await win.loadURL(`anim://p/${projectId}/${sceneId}/index.html?${query}`)
    } catch (err: any) {
      throw new SceneError(`No se pudo abrir la escena: ${err.message}`)
    }
    const info = await win.webContents.executeJavaScript('window.RawCut ? RawCut.ready() : null')
    if (!info) throw new SceneError('La escena no cargó anim://runtime/rawcut.js')
    errors.push(...info.errors)
    if (errors.length) throw new SceneError(`Errores de JavaScript: ${[...new Set(errors)].slice(0, 5).join(' | ')}`)
    const duration = Math.min(60, Number(info.duration) || 0)
    if (duration <= 0) throw new SceneError('La escena no tiene duración: usa RawCut.setDuration(segundos)')
    const frames = Math.max(1, Math.round(duration * fps))
    const out = join(sceneDir(projectId, sceneId), `render-${shortId()}.mp4`)
    const ff = spawn(ffmpegPath(), ['-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${W}x${H}`, '-r', String(fps), '-i', '-',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out])
    let stderr = ''
    ff.stderr.on('data', (d) => { stderr += d })
    const finished = new Promise<void>((resolve, reject) => ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(stderr || `FFmpeg terminó con ${code}`)))))
    for (let i = 0; i < frames; i++) {
      await win.webContents.executeJavaScript(`RawCut.seek(${(i / fps).toFixed(5)})`)
      let image = await win.webContents.capturePage()
      const size = image.getSize()
      if (size.width !== W || size.height !== H) image = image.resize({ width: W, height: H })
      if (!ff.stdin.write(image.toBitmap())) await once(ff.stdin, 'drain')
      if (i % 6 === 0) onProgress(i / frames)
    }
    ff.stdin.end()
    await finished
    const late: string[] = await win.webContents.executeJavaScript('RawCut.errors.slice()')
    return { path: out, duration: frames / fps, width: W, height: H, warnings: [...new Set([...errors, ...late])] }
  } finally {
    win.destroy()
  }
}

/** Voz de borrador con la voz del sistema. Se puede reemplazar luego por la tuya. */
export async function voiceDraft(projectId: string, scene: AnimScene, voice = 'Paulina'): Promise<Asset> {
  if (!scene.narration.trim()) throw new Error('La escena no tiene narración')
  const dir = sceneDir(projectId, scene.id)
  mkdirSync(dir, { recursive: true })
  const aiff = join(tmpdir(), `rawcut-voz-${shortId()}.aiff`)
  const out = join(dir, `voz-${shortId()}.m4a`)
  try {
    await exec('say', ['-v', voice, '-o', aiff, scene.narration])
    await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-i', aiff, '-c:a', 'aac', '-b:a', '128k', out])
  } finally {
    rmSync(aiff, { force: true })
  }
  const info = await probe(out)
  return { ...info, id: scene.voiceAssetId ?? shortId(), name: `Voz: ${scene.title}`, origin: 'generated', sceneId: scene.id, analysis: { status: 'none' } }
}

const sceneNumber = (p: Project, sceneId: string) => (p.animation?.scenes.findIndex((s) => s.id === sceneId) ?? 0) + 1

/** Renderiza escenas (voz incluida si el proyecto la usa) y arma la línea de tiempo. */
export async function renderScenes(projectId: string, sceneIds: string[] | undefined, author: string): Promise<{ id: string; ok: boolean; message: string }[]> {
  const project = getProject(projectId)
  if (!project.animation) throw new Error('Este proyecto no es un video animado')
  const ids = sceneIds?.length ? sceneIds : project.animation.scenes.filter((s) => s.status !== 'ready').map((s) => s.id)
  const results: { id: string; ok: boolean; message: string }[] = []
  const job = startJob('reframe', `Animar ${ids.length} ${ids.length === 1 ? 'escena' : 'escenas'}`, projectId)
  const meta = { author, label: 'Escena animada', silent: true }
  try {
    for (const [index, id] of ids.entries()) {
      let p = getProject(projectId)
      const scene = p.animation!.scenes.find((s) => s.id === id)
      if (!scene) { results.push({ id, ok: false, message: 'No existe' }); continue }
      apply(projectId, [{ op: 'upsert_scene', args: { scene: { id, status: 'rendering', error: undefined } } }], meta)
      job.detail(`Escena ${sceneNumber(p, id)}: ${scene.title}`)
      try {
        let voiceDuration = scene.voiceDuration
        if (p.animation!.voice && scene.narration.trim() && (scene.voiceText !== scene.narration || !p.assets.some((a) => a.id === scene.voiceAssetId))) {
          const voice = await voiceDraft(projectId, scene)
          const exists = p.assets.some((a) => a.id === voice.id)
          apply(projectId, [
            exists ? { op: 'update_asset', args: { assetId: voice.id, patch: voice } } : { op: 'add_asset', args: { asset: voice } },
            { op: 'upsert_scene', args: { scene: { id, voiceAssetId: voice.id, voiceDuration: voice.duration, voiceText: scene.narration } } }
          ], meta)
          voiceDuration = voice.duration
          void analyze(projectId, voice.id, true).catch(() => undefined)
        }
        const res = await captureScene(projectId, id, p.format, voiceDuration ? voiceDuration + 0.35 : undefined, (v) => job.progress((index + v) / ids.length))
        p = getProject(projectId)
        const current = p.animation!.scenes.find((s) => s.id === id)!
        const previous = p.assets.find((a) => a.id === current.assetId)
        const asset: Asset = {
          id: previous?.id ?? shortId(), kind: 'video', name: `Escena ${sceneNumber(p, id)}: ${current.title}`, path: res.path, duration: res.duration,
          width: res.width, height: res.height, fps: p.format.fps, rotation: 0, hasAudio: false, codec: 'h264', origin: 'generated', sceneId: id, analysis: { status: 'none' }
        }
        apply(projectId, [
          previous ? { op: 'update_asset', args: { assetId: asset.id, patch: asset } } : { op: 'add_asset', args: { asset } },
          { op: 'upsert_scene', args: { scene: { id, status: 'ready', assetId: asset.id, duration: res.duration } } }
        ], meta)
        // El render anterior ya no se usa.
        if (previous && previous.path !== res.path) rmSync(previous.path, { force: true })
        void analyze(projectId, asset.id, true).catch(() => undefined)
        results.push({ id, ok: true, message: `${res.duration.toFixed(1)} s${res.warnings.length ? `. Avisos: ${res.warnings.slice(0, 3).join(' | ')}` : ''}` })
      } catch (err: any) {
        apply(projectId, [{ op: 'upsert_scene', args: { scene: { id, status: 'error', error: err.message } } }], meta)
        results.push({ id, ok: false, message: err.message })
      }
    }
    apply(projectId, [{ op: 'assemble_animation', args: {} }], { author, label: 'Armar el video animado' })
    job.done()
    return results
  } catch (err: any) {
    job.fail(err.message)
    throw err
  }
}

/** Arranca un proyecto animado desde la plantilla del formato, sin Claude ni tokens. */
export async function useTemplate(projectId: string, formatId: string, voice: boolean, author: string) {
  const format = getAnimFormat(formatId)
  if (!format) throw new Error(`No existe el formato animado ${formatId}`)
  const base = join(animRoot(), 'formats', formatId, 'template')
  const calls = [{ op: 'set_animation', args: { formatId, voice } }]
  const scenes = format.template.map((t) => {
    const id = shortId()
    mkdirSync(sceneDir(projectId, id), { recursive: true })
    copyFileSync(join(base, `${t.id}.html`), join(sceneDir(projectId, id), 'index.html'))
    return { op: 'upsert_scene', args: { scene: { id, title: t.title, narration: t.narration, status: 'draft' } } }
  })
  apply(projectId, [...calls, ...scenes], { author, label: `Plantilla ${format.name}` })
  return renderScenes(projectId, undefined, author)
}
