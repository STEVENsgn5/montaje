// Puente con el binario Swift: segmentación, caras y transcripción.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import type { Matte, Project, Reframe, ReframeSample, VideoClip } from '@shared/types'
import { startJob } from './bus'
import { readAssetData } from './media'
import { nativePath, projectPath, shortId } from './paths'

export function runNative<T>(command: string, args: string[], onProgress?: (p: number) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const proc = spawn(nativePath(), [command, ...args])
    let buffer = ''
    let result: T | undefined
    let error = ''
    proc.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const msg = JSON.parse(line)
          if (msg.progress !== undefined) onProgress?.(msg.progress)
          if (msg.result !== undefined) result = msg.result
          if (msg.error) error = msg.error
        } catch { /* línea parcial o ajena */ }
      }
    })
    proc.stderr.on('data', (d) => { error ||= String(d).slice(0, 400) })
    proc.on('error', (err) => reject(new Error(`No se pudo ejecutar el binario nativo: ${err.message}`)))
    proc.on('close', (code) => {
      if (result !== undefined) resolve(result)
      else reject(new Error(error || `El binario nativo terminó con código ${code}`))
    })
  })
}

export async function generateMatte(project: Project, assetId: string, mode: 'person' | 'subject', start: number, end: number, fps = 15): Promise<Matte> {
  const asset = project.assets.find((a) => a.id === assetId)
  if (!asset) throw new Error(`No existe el medio ${assetId}`)
  const reuse = project.mattes.find((m) => m.assetId === assetId && m.mode === mode && m.start <= start + 0.01 && m.start + m.frames / m.fps >= Math.min(end, asset.duration) - 0.2)
  if (reuse) return reuse
  const id = shortId()
  const dir = projectPath(project.id, 'mattes', id, 'x').replace(/\/x$/, '')
  const job = startJob('matte', `${mode === 'person' ? 'Recortar persona' : 'Recortar sujeto'} en ${asset.name}`, project.id)
  try {
    const res = await runNative<{ frames: number; fps: number; start: number; width: number; height: number; emptyFrames: number }>(
      'segment', [asset.path, '--out', dir, '--mode', mode, '--fps', String(fps), '--start', String(start), '--end', String(end), '--maxSide', '720'],
      (p) => job.progress(p)
    )
    job.done()
    return { id, assetId, mode, fps: res.fps, start: res.start, frames: res.frames, width: res.width, height: res.height, dir }
  } catch (err: any) {
    rmSync(dir, { recursive: true, force: true })
    job.fail(err.message)
    throw err
  }
}

interface FaceResult { width: number; height: number; samples: { t: number; source: string; boxes: { x: number; y: number; w: number; h: number; c: number }[] }[] }

/** Convierte detecciones de cara en una ruta de encuadre estable. */
export async function computeReframe(project: Project, clip: VideoClip, opts: { zoom?: number; smooth?: number } = {}): Promise<{ reframe: Reframe; faces: number; total: number }> {
  const asset = project.assets.find((a) => a.id === clip.assetId)
  if (!asset) throw new Error('El clip no tiene medio')
  const start = clip.in
  const end = clip.in + clip.duration * clip.speed
  const job = startJob('reframe', `Seguir sujeto en ${clip.label ?? asset.name}`, project.id)
  try {
    const res = await runNative<FaceResult>('faces', [asset.path, '--fps', '5', '--start', String(start), '--end', String(end)], (p) => job.progress(p))
    const scenes = readAssetData(project.id, asset.id)?.scenes ?? []
    const zoom = opts.zoom ?? 1
    const samples: ReframeSample[] = []
    let cx = 0.5
    let cy = 0.45
    let area = 0
    let faces = 0
    let first = true
    const raw: { t: number; cx: number; cy: number; cut: boolean }[] = []
    let lastT = start
    for (const s of res.samples) {
      const cut = scenes.some((c) => c > lastT && c <= s.t)
      lastT = s.t
      if (s.boxes.length) {
        // Prefiere el sujeto más grande y más cercano al anterior para no saltar entre personas.
        const best = [...s.boxes].sort((a, b) => score(b) - score(a))[0]
        cx = best.x
        cy = Math.min(1, best.y + best.h * 0.25)
        area = best.w * best.h
        if (s.source === 'face') faces++
        first = false
      }
      raw.push({ t: s.t, cx, cy, cut: cut || first })
    }
    function score(b: { x: number; y: number; w: number; h: number }) {
      const distance = Math.hypot(b.x - cx, b.y - cy)
      return b.w * b.h - distance * Math.max(area, 0.02) * 0.8
    }
    // Zona muerta y suavizado en ambos sentidos: el encuadre se mueve poco y sin retraso.
    const dead = 0.035
    let hold = raw[0] ?? { cx: 0.5, cy: 0.45 }
    const held = raw.map((r) => {
      if (r.cut || Math.abs(r.cx - hold.cx) > dead) hold = { ...hold, cx: r.cx }
      if (r.cut || Math.abs(r.cy - hold.cy) > dead) hold = { ...hold, cy: r.cy }
      return { t: r.t, cx: hold.cx, cy: hold.cy, cut: r.cut }
    })
    const alpha = opts.smooth ?? 0.22
    const forward = held.map((r) => ({ ...r }))
    for (let i = 1; i < forward.length; i++) {
      if (forward[i].cut) continue
      forward[i].cx = forward[i - 1].cx + (forward[i].cx - forward[i - 1].cx) * alpha
      forward[i].cy = forward[i - 1].cy + (forward[i].cy - forward[i - 1].cy) * alpha
    }
    for (let i = forward.length - 2; i >= 0; i--) {
      if (forward[i + 1].cut) continue
      forward[i].cx = forward[i + 1].cx + (forward[i].cx - forward[i + 1].cx) * alpha
      forward[i].cy = forward[i + 1].cy + (forward[i].cy - forward[i + 1].cy) * alpha
    }
    for (const r of forward) samples.push({ t: +r.t.toFixed(3), cx: +r.cx.toFixed(4), cy: +r.cy.toFixed(4), zoom })
    job.done()
    return { reframe: { samples }, faces, total: res.samples.length }
  } catch (err: any) {
    job.fail(err.message)
    throw err
  }
}
