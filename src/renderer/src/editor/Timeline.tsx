import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, Lock, Magnet, MousePointer2, Scissors, Trash2, Unlock, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react'
import { AGENT_ROLES } from '@shared/presets'
import { clipEnd, fmtTime, projectDuration } from '@shared/timeline'
import type { Clip, Project, Track, VideoClip } from '@shared/types'
import { mediaUrl } from '../engine/compositor'
import { player } from '../engine/player'
import { rpc, useApp } from '../store'

interface Visual { thumbs?: { img: HTMLImageElement; every: number; cols: number; w: number; h: number; count: number }; peaks?: Uint8Array }
const visuals = new Map<string, Promise<Visual>>()

function loadVisual(projectId: string, assetId: string, ready: boolean): Promise<Visual> {
  const key = `${assetId}:${ready}`
  let cached = visuals.get(key)
  if (!cached) {
    cached = (async () => {
      const out: Visual = {}
      const meta = await rpc<any>('media.thumbs', projectId, assetId)
      if (meta) {
        const img = new Image()
        img.src = mediaUrl(meta.path)
        await img.decode().catch(() => undefined)
        out.thumbs = { img, every: meta.every, cols: meta.cols, w: meta.w, h: meta.h, count: meta.count }
      }
      const peaks = await rpc<string | null>('media.peaksPath', projectId, assetId)
      if (peaks) out.peaks = new Uint8Array(await (await fetch(mediaUrl(peaks))).arrayBuffer())
      return out
    })()
    visuals.set(key, cached)
  }
  return cached
}

function ClipVisual({ clip, width, height, project }: { clip: VideoClip | Extract<Clip, { type: 'audio' }>; width: number; height: number; project: Project }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const asset = project.assets.find((a) => a.id === clip.assetId)
  const ready = asset?.analysis.status === 'ready'
  useEffect(() => {
    let alive = true
    const canvas = ref.current
    if (!canvas || !asset) return
    const dpr = window.devicePixelRatio || 1
    const W = Math.min(4096, Math.ceil(width * dpr))
    const H = Math.ceil(height * dpr)
    canvas.width = W
    canvas.height = H
    void loadVisual(project.id, asset.id, ready).then((v) => {
      if (!alive) return
      const ctx = canvas.getContext('2d')!
      ctx.clearRect(0, 0, W, H)
      const scale = W / width
      const isVideo = clip.type === 'video'
      const stripH = isVideo && v.peaks ? H * 0.62 : isVideo ? H : 0
      if (isVideo && v.thumbs) {
        const t = v.thumbs
        const tw = (t.w / t.h) * stripH
        for (let x = 0; x < W; x += tw) {
          const src = clip.in + (x / scale) * ((clip.duration * clip.speed) / width)
          const i = Math.min(t.count - 1, Math.floor(src / t.every))
          ctx.drawImage(t.img, (i % t.cols) * t.w, Math.floor(i / t.cols) * t.h, t.w, t.h, x, 0, tw, stripH)
        }
      }
      if (v.peaks) {
        const top = stripH
        const areaH = H - top
        ctx.fillStyle = isVideo ? 'rgba(160,220,255,0.75)' : 'rgba(180,255,200,0.85)'
        const perPx = ((clip.duration * clip.speed) / W) * 50
        for (let x = 0; x < W; x++) {
          const a = Math.floor(clip.in * 50 + x * perPx)
          const b = Math.max(a + 1, Math.floor(clip.in * 50 + (x + 1) * perPx))
          let peak = 0
          for (let k = a; k < b && k < v.peaks.length; k++) peak = Math.max(peak, v.peaks[k])
          const h = (peak / 255) * areaH * 0.92 * Math.min(1.4, clip.volume || 0.05)
          ctx.fillRect(x, top + (areaH - h) / 2, 1, Math.max(0.5, h))
        }
      }
    })
    return () => { alive = false }
  }, [asset, clip.in, clip.duration, clip.speed, clip.volume, clip.type, width, height, project.id, ready])
  return <canvas ref={ref} className="clip-canvas" style={{ width: '100%', height: '100%' }} />
}

const ROW_HEIGHT: Record<Track['kind'], number> = { video: 58, text: 30, audio: 42 }

interface Drag { clipId: string; mode: 'move' | 'left' | 'right'; start: number; end: number; trackId: string; moved: boolean }

export function Timeline() {
  const project = useApp((s) => s.project)!
  const { selection, tool, set, edit, conversation } = useApp()
  const [pps, setPps] = useState(40)
  const [snap, setSnap] = useState(true)
  const [drag, setDrag] = useState<Drag | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const autoFit = useRef(true)
  const active = conversation?.runs.some((r) => r.status === 'running')

  const duration = projectDuration(project)
  const totalW = Math.max((duration + 20) * pps, 800)
  const rows = useMemo(() => [...project.tracks].reverse(), [project.tracks])

  // Ajusta el zoom al contenido hasta que el usuario lo cambie.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || !autoFit.current || duration <= 0) return
    setPps(Math.max(4, Math.min(120, (el.clientWidth - 150) / (duration * 1.08))))
  }, [duration])

  useEffect(() => {
    const paint = (t: number) => {
      if (playheadRef.current) playheadRef.current.style.transform = `translateX(${t * pps}px)`
      const el = scrollRef.current
      if (el && player.playing) {
        const x = t * pps
        if (x > el.scrollLeft + el.clientWidth - 180) el.scrollLeft = x - 200
      }
    }
    paint(player.time)
    return player.onTime(paint)
  }, [pps])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      autoFit.current = false
      setPps((v) => Math.max(2, Math.min(400, v * Math.exp(-e.deltaY * 0.01))))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!
    return Math.max(0, (clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps)
  }

  const snapTime = (t: number, ignore: string): number => {
    if (!snap) return t
    const threshold = 8 / pps
    const points = [0, player.time]
    for (const tr of project.tracks) for (const c of tr.clips) if (c.id !== ignore) points.push(c.start, clipEnd(c))
    let best = t
    let bestD = threshold
    for (const p of points) {
      const d = Math.abs(p - t)
      if (d < bestD) { best = p; bestD = d }
    }
    return best
  }

  const beginScrub = (e: React.PointerEvent) => {
    player.pause()
    player.seek(timeAt(e.clientX))
    const move = (ev: PointerEvent) => player.seek(timeAt(ev.clientX))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const beginClip = (e: React.PointerEvent, clip: Clip, track: Track, mode: Drag['mode']) => {
    e.stopPropagation()
    if (track.locked) return
    if (tool === 'blade') {
      void edit([{ op: 'split_clip', args: { time: timeAt(e.clientX), clipId: clip.id } }], 'Dividir clip')
      return
    }
    set({ selection: clip.id })
    const originX = e.clientX
    const startTime = clip.start
    const endTime = clipEnd(clip)
    const originTrack = track.id
    let current: Drag = { clipId: clip.id, mode, start: startTime, end: endTime, trackId: originTrack, moved: false }
    const move = (ev: PointerEvent) => {
      const delta = (ev.clientX - originX) / pps
      if (!current.moved && Math.abs(ev.clientX - originX) < 3) return
      let next = { ...current, moved: true }
      if (mode === 'move') {
        let s = Math.max(0, startTime + delta)
        const snappedStart = snapTime(s, clip.id)
        const snappedEnd = snapTime(s + clip.duration, clip.id)
        if (snappedStart !== s) s = snappedStart
        else if (snappedEnd !== s + clip.duration) s = snappedEnd - clip.duration
        next = { ...next, start: Math.max(0, s), end: Math.max(0, s) + clip.duration }
        const row = document.elementsFromPoint(ev.clientX, ev.clientY).find((n) => (n as HTMLElement).dataset?.track) as HTMLElement | undefined
        if (row) {
          const target = project.tracks.find((t) => t.id === row.dataset.track)
          const compatible = target && !target.locked && (clip.type === 'audio' ? target.kind === 'audio' : clip.type === 'text' || clip.type === 'captions' ? target.kind === 'text' : target.kind === 'video')
          if (compatible) next.trackId = target.id
        }
      } else if (mode === 'left') {
        next.start = Math.min(endTime - 0.05, Math.max(0, snapTime(startTime + delta, clip.id)))
      } else {
        next.end = Math.max(startTime + 0.05, snapTime(endTime + delta, clip.id))
      }
      current = next
      setDrag(next)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrag(null)
      if (!current.moved) return
      if (mode === 'move') void edit([{ op: 'move_clip', args: { clipId: clip.id, start: current.start, trackId: current.trackId } }], 'Mover clip')
      else void edit([{ op: 'trim_clip', args: { clipId: clip.id, start: current.start, end: current.end } }], 'Recortar clip')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const dropOnRow = (e: React.DragEvent, track: Track) => {
    const assetId = e.dataTransfer.getData('application/x-montaje-asset')
    if (!assetId) return
    e.preventDefault()
    e.stopPropagation()
    const asset = project.assets.find((a) => a.id === assetId)
    const fits = asset && ((asset.kind === 'audio' && track.kind === 'audio') || (asset.kind !== 'audio' && track.kind === 'video'))
    void edit([{ op: 'add_clip', args: { assetId, start: timeAt(e.clientX), ...(fits ? { trackId: track.id } : {}) } }], `Añadir ${asset?.name ?? 'clip'}`)
  }

  const step = pps > 120 ? 1 : pps > 50 ? 2 : pps > 20 ? 5 : pps > 8 ? 15 : pps > 3 ? 30 : 60
  const ticks = useMemo(() => Array.from({ length: Math.ceil(totalW / pps / step) + 1 }, (_, i) => i * step), [totalW, pps, step])

  return (
    <div className={`timeline ${tool === 'blade' ? 'blade' : ''}`}>
      <div className="tl-toolbar">
        <div className="segmented small">
          <button className={tool === 'select' ? 'on' : ''} onClick={() => set({ tool: 'select' })} title="Seleccionar (V)" aria-label="Seleccionar"><MousePointer2 size={13} /></button>
          <button className={tool === 'blade' ? 'on' : ''} onClick={() => set({ tool: 'blade' })} title="Cortar (B)" aria-label="Cortar"><Scissors size={13} /></button>
        </div>
        <button className={`icon-btn ${snap ? 'on' : ''}`} onClick={() => setSnap(!snap)} title="Imán" aria-label="Imán"><Magnet size={14} /></button>
        <button className="icon-btn" disabled={!selection} title="Borrar selección" aria-label="Borrar selección" onClick={() => { if (selection) { void edit([{ op: 'delete_clips', args: { clipIds: [selection] } }], 'Borrar clip'); set({ selection: null }) } }}><Trash2 size={14} /></button>
        <span className="grow" />
        {active && <span className="tl-live"><i /> Claude está editando</span>}
        <span className="tl-duration">{fmtTime(duration)}</span>
        <button className="icon-btn" onClick={() => { autoFit.current = false; setPps((v) => Math.max(2, v / 1.4)) }} aria-label="Alejar"><ZoomOut size={14} /></button>
        <button className="icon-btn" onClick={() => { autoFit.current = false; setPps((v) => Math.min(400, v * 1.4)) }} aria-label="Acercar"><ZoomIn size={14} /></button>
      </div>
      <div className="tl-body">
        <div className="tl-heads">
          <div className="tl-ruler-spacer" />
          {rows.map((t) => (
            <div key={t.id} className="tl-head" style={{ height: ROW_HEIGHT[t.kind] }}>
              <span title={t.name}>{t.name}</span>
              <div className="tl-head-actions">
                {t.kind === 'audio' || t.kind === 'video' ? (
                  <button aria-label={t.muted ? 'Activar audio' : 'Silenciar'} onClick={() => void edit([{ op: 'update_track', args: { trackId: t.id, muted: !t.muted } }], 'Silenciar pista')}>{t.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}</button>
                ) : null}
                {t.kind !== 'audio' && <button aria-label={t.hidden ? 'Mostrar' : 'Ocultar'} onClick={() => void edit([{ op: 'update_track', args: { trackId: t.id, hidden: !t.hidden } }], 'Ocultar pista')}>{t.hidden ? <EyeOff size={12} /> : <Eye size={12} />}</button>}
                <button aria-label={t.locked ? 'Desbloquear' : 'Bloquear'} onClick={() => void edit([{ op: 'update_track', args: { trackId: t.id, locked: !t.locked } }], 'Bloquear pista')}>{t.locked ? <Lock size={12} /> : <Unlock size={12} />}</button>
              </div>
            </div>
          ))}
        </div>
        <div className="tl-scroll" ref={scrollRef} onPointerDown={(e) => { if (e.target === e.currentTarget) set({ selection: null }) }}>
          <div className="tl-canvas" style={{ width: totalW }}>
            <div className="tl-ruler" onPointerDown={beginScrub}>
              {ticks.map((t) => <span key={t} style={{ left: t * pps }}>{fmtTime(t).slice(0, 5)}</span>)}
            </div>
            {rows.map((track) => (
              <div key={track.id} className={`tl-row ${track.kind} ${track.locked ? 'locked' : ''} ${track.hidden ? 'hidden-track' : ''}`} data-track={track.id} style={{ height: ROW_HEIGHT[track.kind] }}
                onPointerDown={(e) => { if (e.target === e.currentTarget) { set({ selection: null }); if (tool === 'select') beginScrub(e) } }}
                onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-montaje-asset')) e.preventDefault() }} onDrop={(e) => dropOnRow(e, track)}>
                {track.clips.map((clip) => {
                  if (drag?.clipId === clip.id && drag.trackId !== track.id) return null
                  return <ClipView key={clip.id} clip={clip} track={track} project={project} pps={pps} selected={selection === clip.id} drag={drag?.clipId === clip.id ? drag : null} height={ROW_HEIGHT[track.kind]} onBegin={beginClip} />
                })}
                {drag && drag.trackId === track.id && !track.clips.some((c) => c.id === drag.clipId) && (() => {
                  const clip = project.tracks.flatMap((t) => t.clips).find((c) => c.id === drag.clipId)
                  return clip ? <ClipView clip={clip} track={track} project={project} pps={pps} selected drag={drag} height={ROW_HEIGHT[track.kind]} onBegin={beginClip} /> : null
                })()}
              </div>
            ))}
            <div className="tl-playhead" ref={playheadRef}><i /></div>
          </div>
        </div>
      </div>
    </div>
  )
}

function ClipView({ clip, track, project, pps, selected, drag, height, onBegin }: { clip: Clip; track: Track; project: Project; pps: number; selected: boolean; drag: Drag | null; height: number; onBegin: (e: React.PointerEvent, c: Clip, t: Track, m: Drag['mode']) => void }) {
  const start = drag ? drag.start : clip.start
  const end = drag ? drag.end : clipEnd(clip)
  const width = Math.max(2, (end - start) * pps)
  const authorRole = Object.entries(AGENT_ROLES).find(([, v]) => v.name === clip.author)
  const isMedia = clip.type === 'video' || clip.type === 'audio'
  return (
    <div className={`tl-clip ${clip.type} ${selected ? 'selected' : ''} ${drag ? 'dragging' : ''}`} style={{ left: start * pps, width }} onPointerDown={(e) => onBegin(e, clip, track, 'move')} title={clip.label}>
      {isMedia && <ClipVisual clip={clip as VideoClip} width={(clip.duration) * pps} height={height - 2} project={project} />}
      {width > 34 && (
        <span className="clip-label">
          {authorRole && <i style={{ background: authorRole[1].color }} title={`Hecho por ${authorRole[1].name}`} />}
          {clip.type === 'text' ? clip.text : clip.label ?? clip.type}
        </span>
      )}
      <span className="trim left" onPointerDown={(e) => onBegin(e, clip, track, 'left')} />
      <span className="trim right" onPointerDown={(e) => onBegin(e, clip, track, 'right')} />
    </div>
  )
}
