import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, Download, Minimize2, Redo2, Undo2 } from 'lucide-react'
import { FORMATS } from '@shared/presets'
import { clipEnd, findClip } from '@shared/timeline'
import { AgentPanel } from '../editor/AgentPanel'
import { HistoryPanel } from '../editor/HistoryPanel'
import { Inspector } from '../editor/Inspector'
import { MediaPanel } from '../editor/MediaPanel'
import { Timeline } from '../editor/Timeline'
import { TranscriptPanel } from '../editor/TranscriptPanel'
import { Viewer } from '../editor/Viewer'
import { player } from '../engine/player'
import { rpc, useApp } from '../store'
import { Segmented } from '../ui/kit'

export function Editor() {
  const { project, closeProject, set, leftTab, rightTab, jobs, conversation, edit } = useApp()
  const [editingName, setEditingName] = useState(false)
  const running = useMemo(() => Object.values(jobs).filter((j) => j.status === 'running' && j.projectId === project?.id), [jobs, project?.id])
  const activeRun = conversation?.runs.find((r) => r.status === 'running' || r.status === 'waiting')

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return
      const state = useApp.getState()
      const p = state.project
      if (!p) return
      const fps = p.format.fps
      if (e.code === 'Space') { e.preventDefault(); player.toggle() }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); player.seek(player.time - (e.shiftKey ? 1 : 1 / fps)) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); player.seek(player.time + (e.shiftKey ? 1 : 1 / fps)) }
      else if (e.key === 'Home') player.seek(0)
      else if (e.key === 'End') player.seek(player.duration())
      else if (e.key === 'b' && !e.metaKey) state.set({ tool: state.tool === 'blade' ? 'select' : 'blade' })
      else if (e.key === 'v' && !e.metaKey) state.set({ tool: 'select' })
      else if (e.key === 's' && !e.metaKey) void state.edit([{ op: 'split_clip', args: { time: player.time } }], 'Dividir')
      else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selection) {
        const found = findClip(p, state.selection)
        if (!found) return
        const main = p.tracks[found.trackIndex].name === 'Principal'
        void state.edit([{ op: 'delete_clips', args: { clipIds: [state.selection], ripple: main } }], 'Borrar clip')
        state.set({ selection: null })
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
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

  return (
    <div className="editor" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={(e) => void dropFiles(e)}>
      <header className="topbar">
        <button className="icon-btn" onClick={() => void closeProject()} aria-label="Volver a proyectos"><ChevronLeft size={17} /></button>
        <div className="topbar-title">
          {editingName ? (
            <input autoFocus defaultValue={project.name} onBlur={(e) => { setEditingName(false); if (e.target.value.trim() && e.target.value !== project.name) void edit([{ op: 'rename_project', args: { name: e.target.value } }], 'Renombrar') }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
          ) : (
            <button onClick={() => setEditingName(true)}>{project.name}</button>
          )}
        </div>
        <div className="topbar-group">
          <button className="icon-btn" onClick={() => void rpc('projects.undo', project.id)} aria-label="Deshacer" title="Deshacer (⌘Z)"><Undo2 size={15} /></button>
          <button className="icon-btn" onClick={() => void rpc('projects.redo', project.id)} aria-label="Rehacer" title="Rehacer (⇧⌘Z)"><Redo2 size={15} /></button>
        </div>
        <div className="topbar-center">
          {running.length > 0 && (
            <div className="activity" title={running.map((j) => j.title).join('\n')}>
              <span className="spinner" />
              <span>{running[0].detail ?? running[0].title}{running[0].progress >= 0 ? ` · ${Math.round(running[0].progress * 100)} %` : ''}</span>
              {running.length > 1 && <em>+{running.length - 1}</em>}
            </div>
          )}
        </div>
        <div className="topbar-group">
          <select className="format-select" aria-label="Formato" value={project.format.id} onChange={(e) => void edit([{ op: 'set_format', args: { formatId: e.target.value } }], 'Cambiar formato')}>
            {FORMATS.map((f) => <option key={f.id} value={f.id}>{f.name} · {f.width}×{f.height}</option>)}
          </select>
          <button className={`btn ${activeRun ? 'tinted' : ''}`} onClick={() => void rpc('window.minimize')} title="Sigue trabajando en una mini ventana (⇧⌘M)"><Minimize2 size={14} /> Segundo plano</button>
          <button className="btn primary" onClick={() => set({ sheet: 'export' })}><Download size={14} /> Exportar</button>
        </div>
      </header>

      <aside className="pane left">
        <div className="pane-head">
          <Segmented value={leftTab} onChange={(v) => set({ leftTab: v })} options={[{ id: 'media', label: 'Medios' }, { id: 'transcript', label: 'Transcripción' }]} />
        </div>
        {leftTab === 'media' ? <MediaPanel /> : <TranscriptPanel />}
      </aside>

      <main className="stage"><Viewer /></main>

      <aside className="pane right">
        <div className="pane-head">
          <Segmented value={rightTab} onChange={(v) => set({ rightTab: v })} options={[{ id: 'claude', label: 'Claude' }, { id: 'inspector', label: 'Inspector' }, { id: 'history', label: 'Historial' }]} />
        </div>
        {rightTab === 'claude' && <AgentPanel />}
        {rightTab === 'inspector' && <Inspector />}
        {rightTab === 'history' && <HistoryPanel />}
      </aside>

      <section className="timeline-area"><Timeline /></section>
    </div>
  )
}
