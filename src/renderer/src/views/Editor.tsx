import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, AudioLines, ChevronLeft, Clapperboard, Download, Film, Keyboard, Minimize2, Palette, Subtitles, Type, Wand2 } from 'lucide-react'
import { clipEnd } from '@shared/timeline'
import { AgentPanel } from '../editor/AgentPanel'
import { HistoryPanel } from '../editor/HistoryPanel'
import { Inspector } from '../editor/Inspector'
import { AudioPanel, CaptionsPanel, FiltersPanel, SmartPanel, TextPanel, TransitionsPanel } from '../editor/LibraryPanels'
import { MediaPanel } from '../editor/MediaPanel'
import { ScenesPanel } from '../editor/ScenesPanel'
import { handleClipboard, handleEditorKey } from '../editor/shortcuts'
import { Timeline } from '../editor/Timeline'
import { Viewer } from '../editor/Viewer'
import { player } from '../engine/player'
import { rpc, useApp, type LeftTab } from '../store'
import { Segmented } from '../ui/kit'

const LEFT_TABS: { id: LeftTab; label: string; icon: typeof Clapperboard }[] = [
  { id: 'media', label: 'Medios', icon: Clapperboard },
  { id: 'audio', label: 'Audio', icon: AudioLines },
  { id: 'text', label: 'Texto', icon: Type },
  { id: 'captions', label: 'Subtítulos', icon: Subtitles },
  { id: 'transitions', label: 'Transiciones', icon: ArrowLeftRight },
  { id: 'filters', label: 'Filtros', icon: Palette },
  { id: 'smart', label: 'IA', icon: Wand2 }
]

const TIMELINE_KEY = 'montaje.timelineHeight'

function savedTimelineHeight(): number {
  try { return Math.max(200, Math.min(640, Number(localStorage.getItem(TIMELINE_KEY)) || 300)) } catch { return 300 }
}

export function Editor() {
  const { project, closeProject, set, leftTab, rightTab, jobs, conversation, edit } = useApp()
  const [editingName, setEditingName] = useState(false)
  const [timelineHeight, setTimelineHeight] = useState(savedTimelineHeight)
  const editorRef = useRef<HTMLDivElement>(null)
  const running = useMemo(() => Object.values(jobs).filter((j) => j.status === 'running' && j.projectId === project?.id), [jobs, project?.id])
  const activeRun = conversation?.runs.find((r) => r.status === 'running' || r.status === 'waiting')

  useEffect(() => {
    const copy = (e: ClipboardEvent) => handleClipboard('copy', e)
    const cut = (e: ClipboardEvent) => handleClipboard('cut', e)
    const paste = (e: ClipboardEvent) => handleClipboard('paste', e)
    window.addEventListener('keydown', handleEditorKey)
    document.addEventListener('copy', copy)
    document.addEventListener('cut', cut)
    document.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('keydown', handleEditorKey)
      document.removeEventListener('copy', copy)
      document.removeEventListener('cut', cut)
      document.removeEventListener('paste', paste)
    }
  }, [])

  // Si el cabezal queda fuera tras un corte de los agentes, se recoloca solo.
  useEffect(() => {
    if (!project) return
    const last = project.tracks.reduce((m, t) => t.clips.reduce((x, c) => Math.max(x, clipEnd(c)), m), 0)
    if (player.time > last) player.seek(last)
  }, [project])

  if (!project) return null

  const dropFiles = async (e: React.DragEvent) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    const paths = [...e.dataTransfer.files].map((f) => window.montaje.pathForFile(f))
    await rpc('media.import', project.id, paths)
    set({ leftTab: 'media' })
  }

  const resize = (e: React.PointerEvent) => {
    const startY = e.clientY
    const startH = timelineHeight
    const max = (editorRef.current?.clientHeight ?? 900) - 260
    const move = (ev: PointerEvent) => setTimelineHeight(Math.max(200, Math.min(max, startH + startY - ev.clientY)))
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      try { localStorage.setItem(TIMELINE_KEY, String(Math.max(200, Math.min(max, startH + startY - ev.clientY)))) } catch { /* preferencia opcional */ }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div className="editor" ref={editorRef} style={{ '--tl-h': `${timelineHeight}px` } as React.CSSProperties}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={(e) => void dropFiles(e)}>
      <header className="topbar">
        <button className="icon-btn" onClick={() => void closeProject()} aria-label="Volver a proyectos" title="Volver a proyectos"><ChevronLeft size={17} /></button>
        <span className="autosave">{running.length ? `${running[0].detail ?? running[0].title}${running[0].progress >= 0 ? ` · ${Math.round(running[0].progress * 100)} %` : ''}` : 'Guardado automáticamente'}</span>
        <div className="topbar-center">
          <div className="topbar-title">
            {editingName ? (
              <input autoFocus defaultValue={project.name} aria-label="Nombre del proyecto" onBlur={(e) => { setEditingName(false); if (e.target.value.trim() && e.target.value !== project.name) void edit([{ op: 'rename_project', args: { name: e.target.value } }], 'Renombrar') }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
            ) : (
              <button onClick={() => setEditingName(true)} title="Cambiar nombre">{project.name}</button>
            )}
          </div>
        </div>
        <div className="topbar-group">
          <button className="icon-btn" onClick={() => set({ sheet: 'shortcuts' })} aria-label="Atajos de teclado" title="Atajos de teclado (⌘/)"><Keyboard size={16} /></button>
          <button className={`btn ${activeRun ? 'tinted' : ''}`} onClick={() => void rpc('window.minimize')} title="Sigue trabajando en una mini ventana (⇧⌘M)"><Minimize2 size={14} /> Segundo plano</button>
          <button className="btn primary" onClick={() => set({ sheet: 'export' })} title="Exportar (⌘⇧E)"><Download size={14} /> Exportar</button>
        </div>
      </header>

      <aside className="pane left">
        <nav className="lib-tabs" aria-label="Biblioteca">
          {(project.animation ? [{ id: 'scenes' as LeftTab, label: 'Escenas', icon: Film }, ...LEFT_TABS] : LEFT_TABS).map((t) => (
            <button key={t.id} className={leftTab === t.id ? 'on' : ''} onClick={() => set({ leftTab: t.id })} aria-pressed={leftTab === t.id}>
              <t.icon size={17} strokeWidth={1.7} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
        {leftTab === 'scenes' && project.animation && <ScenesPanel />}
        {leftTab === 'media' && <MediaPanel />}
        {leftTab === 'audio' && <AudioPanel />}
        {leftTab === 'text' && <TextPanel />}
        {leftTab === 'captions' && <CaptionsPanel />}
        {leftTab === 'transitions' && <TransitionsPanel />}
        {leftTab === 'filters' && <FiltersPanel />}
        {leftTab === 'smart' && <SmartPanel />}
      </aside>

      <main className="stage"><Viewer /></main>

      <aside className="pane right">
        <div className="pane-head">
          <Segmented value={rightTab} onChange={(v) => set({ rightTab: v })} options={[{ id: 'inspector', label: 'Propiedades' }, { id: 'claude', label: 'Claude' }, { id: 'history', label: 'Historial' }]} />
        </div>
        {rightTab === 'claude' && <AgentPanel />}
        {rightTab === 'inspector' && <Inspector />}
        {rightTab === 'history' && <HistoryPanel />}
      </aside>

      <section className="timeline-area">
        <div className="tl-resize" onPointerDown={resize} role="separator" aria-orientation="horizontal" aria-label="Cambiar el alto de la línea de tiempo" />
        <Timeline />
      </section>
    </div>
  )
}
