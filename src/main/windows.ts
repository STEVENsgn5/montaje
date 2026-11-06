import { app, BrowserWindow, Menu, nativeImage, screen, shell, Tray } from 'electron'
import { join } from 'node:path'
import { projectDuration } from '@shared/timeline'
import { activeRuns, onRunsChanged } from './agents/runner'
import { onJobsChanged, runningJobs } from './bus'
import { resourcePath } from './paths'
import { getProject } from './store'

let main: BrowserWindow | null = null
let mini: BrowserWindow | null = null
let tray: Tray | null = null

export const preloadPath = () => join(import.meta.dirname, '../preload/index.cjs')

export function loadRenderer(win: BrowserWindow, route: string) {
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev) void win.loadURL(`${dev}#${route}`)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'), { hash: route })
}

export function createMainWindow(): BrowserWindow {
  if (main && !main.isDestroyed()) {
    main.show()
    main.focus()
    return main
  }
  main = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 680,
    title: 'Montaje',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 15 },
    vibrancy: 'sidebar',
    visualEffectState: 'active',
    backgroundColor: '#00000000',
    show: false,
    webPreferences: { preload: preloadPath(), sandbox: false, backgroundThrottling: false }
  })
  main.once('ready-to-show', () => main?.show())
  main.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  main.on('closed', () => { main = null })
  loadRenderer(main, 'home')
  return main
}

export const mainWindow = () => main

export function showMini() {
  if (mini && !mini.isDestroyed()) {
    mini.showInactive()
    return
  }
  const { workArea } = screen.getPrimaryDisplay()
  const width = 372
  mini = new BrowserWindow({
    width,
    height: 92,
    x: Math.round(workArea.x + workArea.width / 2 - width / 2),
    y: workArea.y + 10,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    hasShadow: true,
    skipTaskbar: true,
    vibrancy: 'hud',
    visualEffectState: 'active',
    roundedCorners: true,
    show: false,
    webPreferences: { preload: preloadPath(), sandbox: false, backgroundThrottling: false }
  })
  mini.setAlwaysOnTop(true, 'floating')
  mini.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  mini.once('ready-to-show', () => mini?.showInactive())
  mini.on('closed', () => { mini = null })
  loadRenderer(mini, 'mini')
}

export function hideMini() { mini?.close() }

export function resizeMini(height: number) {
  if (!mini || mini.isDestroyed()) return
  const bounds = mini.getBounds()
  mini.setBounds({ ...bounds, height: Math.round(height) })
}

/** Oculta el editor y deja la mini ventana flotando mientras los agentes trabajan. */
export function minimizeToBackground() {
  main?.hide()
  showMini()
}

export function restoreFromBackground() {
  hideMini()
  createMainWindow()
}

function refreshStatus() {
  const runs = activeRuns()
  const jobs = runningJobs()
  const count = runs.length + jobs.length
  const waiting = runs.some((r) => r.status === 'waiting')
  if (app.dock) app.dock.setBadge(waiting ? '!' : count ? String(count) : '')
  if (!tray) return
  const measured = jobs.filter((j) => j.progress >= 0)
  const progress = measured.length ? Math.round((measured.reduce((s, j) => s + j.progress, 0) / measured.length) * 100) : null
  tray.setTitle(waiting ? ' Aprobar' : runs.length ? ' Editando' : progress !== null ? ` ${progress} %` : '')
  const lines: Electron.MenuItemConstructorOptions[] = []
  for (const r of runs) {
    let name = r.projectId
    try { name = getProject(r.projectId).name } catch { /* proyecto borrado */ }
    const working = r.agents.filter((a) => a.status === 'working').length
    lines.push({ label: `${name}: ${r.status === 'waiting' ? 'espera tu aprobación' : `${working} agentes trabajando`}`, enabled: false })
  }
  for (const j of jobs) lines.push({ label: `${j.title}${j.progress >= 0 ? ` · ${Math.round(j.progress * 100)} %` : ''}`, enabled: false })
  if (!lines.length) lines.push({ label: 'Sin trabajos en curso', enabled: false })
  tray.setContextMenu(Menu.buildFromTemplate([
    ...lines,
    { type: 'separator' },
    { label: 'Abrir Montaje', click: restoreFromBackground },
    { label: 'Mostrar mini ventana', click: showMini },
    { type: 'separator' },
    { label: 'Salir', role: 'quit' }
  ]))
}

export function createTray() {
  const image = nativeImage.createFromPath(resourcePath('trayTemplate.png'))
  image.setTemplateImage(true)
  tray = new Tray(image)
  tray.setToolTip('Montaje')
  refreshStatus()
  onRunsChanged(refreshStatus)
  onJobsChanged(refreshStatus)
}

export const describeProject = (id: string) => {
  const p = getProject(id)
  return { name: p.name, duration: projectDuration(p) }
}
