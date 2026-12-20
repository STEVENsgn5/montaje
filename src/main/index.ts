import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, nativeTheme, protocol, shell } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { open as openFile, type FileHandle } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { OpCall, Recipe, Settings } from '@shared/types'
import { startMcpServer, stopMcpServer } from './agents/mcp-http'
import { listAnimFormats, registerAnimProtocol, renderScenes, sceneDir, useTemplate } from './animation'
import { runTool, TOOLS } from './agents/tools'
import { activeRuns, answerPlan, getConversation, resetConversation, revertRun, startRun, stopRun } from './agents/runner'
import { allJobs, runningJobs } from './bus'
import { configureEngine, exportProject, exportQueueLength } from './engine'
import { healthReport, startHealthMonitor } from './health'
import { generateImage } from './generate'
import { initLog, log } from './log'
import { createQuitGuard } from './quit'
import * as library from './library'
import { allTranscripts, analyze, importMedia, readAssetData, readTranscript } from './media'
import { computeReframe, generateMatte } from './native'
import { projectPath, resourcePath, shortId } from './paths'
import { getSettings, setSecret, updateSettings } from './settings'
import * as store from './store'
import { timelineWords, findClip } from '@shared/timeline'
import type { VideoClip } from '@shared/types'
import { createMainWindow, createTray, hideMini, minimizeToBackground, preloadPath, resizeMini, restoreFromBackground, showMini } from './windows'

app.setName('RawCut')
if (process.env.MONTAJE_DATA) app.setPath('userData', process.env.MONTAJE_DATA)
else {
  // La app se llamaba Montaje: sus proyectos, estilos y ajustes pasan a la carpeta nueva la primera vez.
  const appData = app.getPath('appData')
  const current = join(appData, 'RawCut')
  const legacy = join(appData, 'Montaje')
  if (!existsSync(current) && existsSync(legacy)) renameSync(legacy, current)
  app.setPath('userData', current)
}
nativeTheme.themeSource = 'dark'

initLog(process.env.MONTAJE_DATA ? join(process.env.MONTAJE_DATA, 'logs') : app.getPath('logs'))
log('INFO', `RawCut ${app.getVersion()} iniciado (pid ${process.pid})`)
// El monitor registra la excepción sin cambiar lo que Electron haría con ella.
process.on('uncaughtExceptionMonitor', (err) => log('ERROR', 'Excepción no capturada', err))
process.on('unhandledRejection', (reason) => { console.error(reason); log('ERROR', 'Promesa rechazada sin capturar', reason) })
app.on('render-process-gone', (_e, contents, details) => log('ERROR', `Una ventana dejó de funcionar (${contents.getURL()})`, details))
app.on('child-process-gone', (_e, details) => log('ERROR', 'Un proceso auxiliar dejó de funcionar', details))

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } },
  { scheme: 'anim', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
])

const MIME: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.bin': 'application/octet-stream', '.json': 'application/json', '.heic': 'image/heic', '.tiff': 'image/tiff', '.bmp': 'image/bmp'
}

/**
 * Lee un rango de un archivo. La vista previa cancela lecturas todo el tiempo (cortes, cursor sobre
 * una tarjeta), así que la cancelación debe cerrar el archivo sin dejar errores sueltos.
 */
function fileStream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  let handle: FileHandle | null = null
  let position = start
  let finished = false
  const finish = async () => {
    finished = true
    const current = handle
    handle = null
    await current?.close().catch(() => undefined)
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        handle ??= await openFile(path, 'r')
        const size = Math.min(1 << 18, end - position + 1)
        const chunk = new Uint8Array(size)
        const { bytesRead } = size > 0 ? await handle.read(chunk, 0, size, position) : { bytesRead: 0 }
        if (finished) return
        if (bytesRead > 0) {
          position += bytesRead
          controller.enqueue(chunk.subarray(0, bytesRead))
        }
        if (bytesRead === 0 || position > end) {
          await finish()
          controller.close()
        }
      } catch (err) {
        if (finished) return
        await finish()
        controller.error(err)
      }
    },
    cancel: finish
  })
}

function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    const path = decodeURIComponent(new URL(request.url).pathname)
    const type = MIME[extname(path).toLowerCase()]
    // Solo sirve tipos de medios: nunca archivos arbitrarios.
    if (!type || !existsSync(path)) return new Response('No encontrado', { status: 404 })
    const size = statSync(path).size
    const headers: Record<string, string> = { 'content-type': type, 'accept-ranges': 'bytes', 'access-control-allow-origin': '*', 'cache-control': 'no-cache' }
    const range = request.headers.get('range')?.match(/bytes=(\d*)-(\d*)/)
    if (range) {
      const start = range[1] ? +range[1] : 0
      const end = range[2] ? Math.min(+range[2], size - 1) : size - 1
      if (start >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } })
      headers['content-range'] = `bytes ${start}-${end}/${size}`
      headers['content-length'] = String(end - start + 1)
      return new Response(fileStream(path, start, end), { status: 206, headers })
    }
    headers['content-length'] = String(size)
    return new Response(fileStream(path, 0, size - 1), { status: 200, headers })
  })
}

const handlers: Record<string, (...args: any[]) => unknown> = {
  'projects.list': () => store.listProjects(),
  'projects.create': (name: string, recipe: Recipe) => store.createProject(name, recipe),
  'projects.open': (id: string) => { store.setActiveProjectId(id); return store.getProject(id) },
  'projects.close': () => { store.setActiveProjectId(null) },
  'projects.delete': (id: string) => {
    store.deleteProject(id)
    if (store.getActiveProjectId() === id) store.setActiveProjectId(null)
  },
  'projects.apply': (id: string, calls: OpCall[], label: string) => {
    const { project, placed } = store.apply(id, calls, { author: 'Tú', label })
    // `placed` dice dónde quedó cada clip de `add_clip`: puede no ser la pista pedida.
    return placed.length ? { ...project, placed } : project
  },
  'projects.undo': (id: string) => store.undo(id),
  'projects.redo': (id: string) => store.redo(id),
  'projects.history': (id: string) => store.history(id),
  'projects.restore': (id: string, entry: string) => store.restore(id, entry),
  'projects.checkpoint': (id: string, label: string) => store.checkpoint(id, label, 'Tú'),

  'media.pick': async () => {
    const res = await dialog.showOpenDialog({
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Medios', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'png', 'jpg', 'jpeg', 'webp'] }]
    })
    return res.canceled ? [] : res.filePaths
  },
  'media.import': (id: string, paths: string[]) => importMedia(id, paths),
  'media.analyze': (id: string, assetId: string) => analyze(id, assetId, true),
  'media.transcript': (id: string, assetId: string) => readTranscript(id, assetId),
  'media.data': (id: string, assetId: string) => readAssetData(id, assetId),
  'media.timelineWords': (id: string) => {
    const project = store.getProject(id)
    return timelineWords(project, allTranscripts(project))
  },
  'media.thumbs': (id: string, assetId: string) => {
    const meta = projectPath(id, 'thumbs', `${assetId}.json`)
    if (!existsSync(meta)) return null
    return { ...JSON.parse(readFileSync(meta, 'utf8')), path: projectPath(id, 'thumbs', `${assetId}.jpg`) }
  },
  'media.peaksPath': (id: string, assetId: string) => {
    const path = projectPath(id, 'peaks', `${assetId}.bin`)
    return existsSync(path) ? path : null
  },
  'media.reframe': async (id: string, clipId: string) => {
    const project = store.getProject(id)
    const found = findClip(project, clipId)
    if (!found || found.clip.type !== 'video') throw new Error('Selecciona un clip de video')
    const res = await computeReframe(project, found.clip as VideoClip)
    return store.apply(id, [{ op: 'set_reframe', args: { clipId, reframe: res.reframe } }], { author: 'Tú', label: 'Seguimiento de cara' }).project
  },
  'media.matte': async (id: string, clipId: string, mode: 'person' | 'subject', effect: string) => {
    const project = store.getProject(id)
    const found = findClip(project, clipId)
    if (!found || found.clip.type !== 'video') throw new Error('Selecciona un clip de video')
    const clip = found.clip as VideoClip
    const matte = await generateMatte(project, clip.assetId, mode, clip.in, clip.in + clip.duration * clip.speed)
    return store.apply(id, [
      { op: 'add_matte', args: { matte } },
      { op: 'set_mask', args: { clipId, mask: { type: 'matte', matteId: matte.id, effect, invert: false, feather: 1.5, amount: 0.6 } } }
    ], { author: 'Tú', label: 'Máscara de persona' }).project
  },
  'media.generateImage': (id: string, prompt: string, aspect: string) => generateImage(id, { prompt, aspect, author: 'Tú' }),

  'anim.formats': () => listAnimFormats(),
  'anim.setup': (id: string, formatId: string, voice: boolean) => store.apply(id, [{ op: 'set_animation', args: { formatId, voice } }], { author: 'Tú', label: 'Video animado' }).project,
  'anim.useTemplate': (id: string, formatId: string, voice: boolean) => useTemplate(id, formatId, voice, 'Tú'),
  'anim.render': (id: string, sceneIds?: string[]) => renderScenes(id, sceneIds, 'Tú'),
  'anim.assemble': (id: string) => store.apply(id, [{ op: 'assemble_animation', args: {} }], { author: 'Tú', label: 'Armar el video animado' }).project,
  'anim.reveal': (id: string, sceneId: string) => shell.showItemInFolder(join(sceneDir(id, sceneId), 'index.html')),
  'library.styles': () => library.listStyles(),
  'library.saveStyle': (s) => library.saveStyle(s),
  'library.duplicateStyle': (id: string) => library.duplicateStyle(id),
  'library.deleteStyle': (id: string) => library.deleteStyle(id),
  'library.addStyleExample': (id: string, path: string, kind: 'reference' | 'demo') => library.addStyleExample(id, path, { kind }),
  'library.removeStyleExample': (id: string, example: string) => library.removeStyleExample(id, example),
  'library.brands': () => library.listBrands(),
  'library.saveBrand': (b) => library.saveBrand(b),
  'library.deleteBrand': (id: string) => library.deleteBrand(id),
  'library.recipes': () => library.listRecipes(),
  'library.saveRecipe': (r) => library.saveRecipe(r),
  'library.deleteRecipe': (id: string) => library.deleteRecipe(id),

  'agents.conversation': (id: string) => getConversation(id),
  'agents.start': (opts) => startRun(opts),
  'agents.stop': (id: string) => stopRun(id),
  'agents.answerPlan': (id: string, entry: string, decision, feedback?: string) => answerPlan(id, entry, decision, feedback),
  'agents.revert': (id: string, run: string) => revertRun(id, run),
  'agents.reset': (id: string) => resetConversation(id),

  'export.start': async (id: string, preset: string) => {
    const project = store.getProject(id)
    const dir = join(app.getPath('videos'), 'RawCut')
    mkdirSync(dir, { recursive: true })
    const res = await dialog.showSaveDialog({ defaultPath: join(dir, `${project.name.replace(/[/\\:]/g, '-')}.mp4`), filters: [{ name: 'Video', extensions: ['mp4'] }] })
    if (res.canceled || !res.filePath) return null
    void exportProject(id, preset, res.filePath).catch(() => undefined)
    return res.filePath
  },
  'export.to': (id: string, preset: string, path: string) => exportProject(id, preset, path),
  // Las funciones inteligentes de la interfaz usan las mismas herramientas que Claude, sin gastar tokens.
  'tools.run': (projectId: string, name: string, args: Record<string, unknown>) => {
    const def = TOOLS.find((t) => t.name === name)
    if (!def) throw new Error(`Herramienta desconocida: ${name}`)
    return runTool(def, args, { projectId: () => projectId, author: () => 'Tú' })
  },
  reveal: (path: string) => shell.showItemInFolder(path),
  'open.path': (path: string) => shell.openPath(path),

  'settings.get': () => getSettings(),
  'settings.update': (patch: Partial<Settings>) => {
    const next = updateSettings(patch)
    if (patch.mcpEnabled !== undefined || patch.mcpPort !== undefined) {
      if (next.mcpEnabled) startMcpServer(next.mcpPort)
      else stopMcpServer()
    }
    return next
  },
  'settings.setSecret': (name: 'anthropicKey' | 'geminiKey', value: string | null) => setSecret(name, value),

  'window.minimize': () => minimizeToBackground(),
  'window.restore': () => restoreFromBackground(),
  'window.miniResize': (h: number) => resizeMini(h),
  'window.showMini': () => showMini(),
  'window.hideMini': () => hideMini(),

  'system.health': () => healthReport(),
  'system.snapshot': () => ({
    jobs: allJobs(),
    exportQueue: exportQueueLength(),
    runs: activeRuns().map((r) => {
      let name = r.projectId
      try { name = store.getProject(r.projectId).name } catch { /* borrado */ }
      return { ...r, projectName: name }
    })
  })
}

ipcMain.handle('rpc', async (_e, method: string, args: unknown[]) => {
  const fn = handlers[method]
  if (!fn) throw new Error(`Método desconocido: ${method}`)
  try {
    return await fn(...args)
  } catch (err) {
    log('ERROR', `Falló «${method}»`, err)
    throw err
  }
})

function buildMenu() {
  const send = (channel: string) => () => BrowserWindow.getFocusedWindow()?.webContents.send('menu', channel)
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'Archivo', submenu: [
        { label: 'Nuevo proyecto', accelerator: 'CmdOrCtrl+N', click: send('new') },
        { label: 'Importar medios…', accelerator: 'CmdOrCtrl+I', click: send('import') },
        { label: 'Guardar', accelerator: 'CmdOrCtrl+S', click: send('save') },
        { label: 'Exportar…', accelerator: 'Shift+CmdOrCtrl+E', click: send('export') },
        { type: 'separator' }, { role: 'close' }
      ]
    },
    {
      label: 'Edición', submenu: [
        { id: 'undo', label: 'Deshacer', accelerator: 'CmdOrCtrl+Z', click: send('undo') },
        { id: 'redo', label: 'Rehacer', accelerator: 'Shift+CmdOrCtrl+Z', click: send('redo') },
        { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' },
        { id: 'selectAll', label: 'Seleccionar todo', accelerator: 'CmdOrCtrl+A', click: send('selectAll') }
      ]
    },
    {
      label: 'Ver', submenu: [
        { label: 'Reproductor en pantalla completa', accelerator: 'Ctrl+Cmd+F', click: send('fullscreen') },
        { label: 'Atajos de teclado', accelerator: 'CmdOrCtrl+/', click: send('shortcuts') },
        { type: 'separator' }, { role: 'reload' }, { role: 'toggleDevTools' }
      ]
    },
    { label: 'Ventana', submenu: [{ label: 'Trabajar en segundo plano', accelerator: 'CmdOrCtrl+Shift+M', click: minimizeToBackground }, { role: 'minimize' }, { role: 'zoom' }] }
  ]))
}

app.whenReady().then(() => {
  startHealthMonitor()
  registerMediaProtocol()
  registerAnimProtocol()
  configureEngine(preloadPath)
  library.ensureLibrary()
  buildMenu()
  if (app.dock) app.dock.setIcon(nativeImage.createFromPath(resourcePath('icon.png')))
  createTray()
  createMainWindow()
  const settings = getSettings()
  if (settings.mcpEnabled) startMcpServer(settings.mcpPort)
})

// En Mac la app sigue viva en la barra de menús aunque se cierre la ventana.
app.on('window-all-closed', () => { /* se mantiene en segundo plano */ })
app.on('activate', () => restoreFromBackground())

let quitting = false
async function confirmQuit(): Promise<boolean> {
  // El aviso va como hoja de la ventana principal, a la vista aunque la app estuviera en segundo plano.
  restoreFromBackground()
  const win = createMainWindow()
  win.show()
  app.focus({ steal: true })
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning', message: 'Hay trabajos en curso', detail: 'Si sales ahora, los agentes y exportaciones se detendrán.',
    buttons: ['Seguir trabajando', 'Salir'], defaultId: 0, cancelId: 0
  })
  return response === 1
}

app.on('before-quit', createQuitGuard({
  busy: () => (process.env.MONTAJE_TEST ? 0 : activeRuns().length + runningJobs().length),
  confirm: confirmQuit,
  flush: store.flushAll,
  quit: () => app.quit(),
  log
}))

export { shortId }
