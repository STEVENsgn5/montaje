// Vigilante del proceso principal: registra bloqueos del hilo principal y expone métricas para diagnosticar
// cuando la depuración remota (/json/list) deja de responder.
import { app, BrowserWindow } from 'electron'
import { log } from './log'

const TICK_MS = 500
const WARN_LAG_MS = 400
let last = Date.now()
let maxLag = 0
let lastLag = 0
let blocks = 0
let timer: NodeJS.Timeout | null = null

export function startHealthMonitor() {
  if (timer) return
  last = Date.now()
  timer = setInterval(() => {
    const now = Date.now()
    const lag = Math.max(0, now - last - TICK_MS)
    last = now
    lastLag = lag
    if (lag > maxLag) maxLag = lag
    if (lag > WARN_LAG_MS) {
      blocks++
      log('WARN', `El proceso principal estuvo bloqueado ${lag} ms (rss ${Math.round(process.memoryUsage().rss / 1048576)} MB)`)
    }
  }, TICK_MS)
  timer.unref()
}

export function healthReport() {
  const m = process.memoryUsage()
  return {
    pid: process.pid,
    uptimeSec: Math.round(process.uptime()),
    rssMB: Math.round(m.rss / 1048576),
    heapUsedMB: Math.round(m.heapUsed / 1048576),
    externalMB: Math.round(m.external / 1048576),
    eventLoopLagMs: lastLag,
    maxEventLoopLagMs: maxLag,
    blockEvents: blocks,
    windows: BrowserWindow.getAllWindows().map((w) => ({ id: w.id, destroyed: w.isDestroyed(), url: w.isDestroyed() ? '' : w.webContents.getURL().slice(0, 80) })),
    appMetrics: app.getAppMetrics().map((p) => ({ type: p.type, pid: p.pid, cpu: Math.round(p.cpu.percentCPUUsage * 10) / 10, memMB: Math.round((p.memory.workingSetSize ?? 0) / 1024) }))
  }
}
