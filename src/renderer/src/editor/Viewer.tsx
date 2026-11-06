import { useEffect, useRef, useState } from 'react'
import { Pause, Play, Scan, SkipBack, SkipForward } from 'lucide-react'
import { fmtTime } from '@shared/timeline'
import { player } from '../engine/player'
import { useApp } from '../store'

export function Viewer() {
  const project = useApp((s) => s.project)!
  const { showSafe, set } = useApp()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const timeRef = useRef<HTMLSpanElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [playing, setPlaying] = useState(false)
  const { width, height, fps, safeArea } = project.format

  useEffect(() => {
    const canvas = canvasRef.current!
    player.attach(canvas)
    player.setProject(useApp.getState().project!)
    const offTime = player.onTime((t) => { if (timeRef.current) timeRef.current.textContent = fmtTime(t, useApp.getState().project?.format.fps) })
    const offState = player.onState(() => setPlaying(player.playing))
    return () => { offTime(); offState(); player.detach() }
  }, [])

  useEffect(() => {
    const box = boxRef.current!
    const fit = () => {
      const scale = Math.min((box.clientWidth - 8) / width, (box.clientHeight - 8) / height)
      const w = Math.max(2, width * scale)
      const h = Math.max(2, height * scale)
      setSize({ w, h })
      const dpr = window.devicePixelRatio || 1
      // Se dibuja al tamaño en pantalla, sin pasar del lienzo real.
      const backing = Math.min(1, (w * dpr) / width)
      player.resize(Math.round((width * backing) / 2) * 2, Math.round((height * backing) / 2) * 2)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(box)
    return () => observer.disconnect()
  }, [width, height])

  useEffect(() => {
    if (timeRef.current) timeRef.current.textContent = fmtTime(player.time, fps)
  }, [fps, project])

  return (
    <div className="viewer">
      <div className="viewer-box" ref={boxRef}>
        <div className="canvas-frame" style={{ width: size.w, height: size.h }}>
          <canvas ref={canvasRef} width={2} height={2} onClick={() => player.toggle()} />
          {player.duration() === 0 && <div className="viewer-empty"><strong>El timeline está vacío</strong><span>Arrastra un medio o pídele a Claude que lo edite.</span></div>}
          {showSafe && safeArea && (
            <div className="safe-guide" style={{ top: `${safeArea.top * 100}%`, bottom: `${safeArea.bottom * 100}%`, left: `${safeArea.left * 100}%`, right: `${safeArea.right * 100}%` }} />
          )}
        </div>
      </div>
      <div className="transport">
        <div className="transport-side"><span className="timecode" ref={timeRef}>00:00:00</span></div>
        <div className="transport-main">
          <button className="icon-btn" onClick={() => player.seek(0)} aria-label="Ir al inicio"><SkipBack size={15} /></button>
          <button className="play-btn" onClick={() => player.toggle()} aria-label={playing ? 'Pausar' : 'Reproducir'}>
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <button className="icon-btn" onClick={() => player.seek(player.duration())} aria-label="Ir al final"><SkipForward size={15} /></button>
        </div>
        <div className="transport-side end">
          {safeArea && (
            <button className={`icon-btn ${showSafe ? 'on' : ''}`} title="Zonas seguras" aria-label="Zonas seguras" onClick={() => set({ showSafe: !showSafe })}><Scan size={15} /></button>
          )}
          <span className="timecode dim">{fmtTime(player.duration(), fps)}</span>
        </div>
      </div>
    </div>
  )
}
