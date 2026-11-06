import { useState } from 'react'
import { Clapperboard, Film, Layers, Palette, Plus, Settings as Gear, Sparkles, Trash2 } from 'lucide-react'
import { fmtTime } from '@shared/timeline'
import { mediaUrl } from '../engine/compositor'
import { rpc, useApp, type Section } from '../store'
import { Empty, timeAgo } from '../ui/kit'
import { BrandsView, RecipesView, StylesView } from './Library'
import { SettingsView } from './SettingsView'

const NAV: { id: Section; label: string; icon: typeof Film }[] = [
  { id: 'projects', label: 'Proyectos', icon: Clapperboard },
  { id: 'styles', label: 'Estilos', icon: Sparkles },
  { id: 'brands', label: 'Marcas', icon: Palette },
  { id: 'recipes', label: 'Recetas', icon: Layers }
]

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#64D2FF" /><stop offset="0.55" stopColor="#0A84FF" /><stop offset="1" stopColor="#BF5AF2" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill="url(#lg)" />
      <path d="M14 46V18l18 16 18-16v28" fill="none" stroke="#fff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function Home() {
  const { section, set } = useApp()
  return (
    <div className="home">
      <aside className="sidebar">
        <div className="sidebar-brand"><Logo /><strong>Montaje</strong></div>
        <nav>
          {NAV.map((n) => (
            <button key={n.id} className={section === n.id ? 'on' : ''} onClick={() => set({ section: n.id })}>
              <n.icon size={15} strokeWidth={1.8} /> {n.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <button className={section === 'settings' ? 'on' : ''} onClick={() => set({ section: 'settings' })}><Gear size={15} strokeWidth={1.8} /> Ajustes</button>
        </div>
      </aside>
      <main className="home-main">
        {section === 'projects' && <ProjectsView />}
        {section === 'styles' && <StylesView />}
        {section === 'brands' && <BrandsView />}
        {section === 'recipes' && <RecipesView />}
        {section === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

function ProjectsView() {
  const { projects, set, openProject, loadProjects, fail } = useApp()
  const [confirm, setConfirm] = useState<string | null>(null)
  const remove = async (id: string) => {
    try {
      await rpc('projects.delete', id)
      setConfirm(null)
      await loadProjects()
    } catch (err) { fail(err) }
  }
  return (
    <div className="page">
      <header className="page-head">
        <div className="drag-spacer" />
        <div>
          <h1>Proyectos</h1>
          <p>Cada proyecto guarda sus medios, su corte y todo lo que hizo Claude.</p>
        </div>
        <button className="btn primary" onClick={() => set({ sheet: 'new' })}><Plus size={15} /> Nuevo proyecto</button>
      </header>
      {projects.length === 0 ? (
        <Empty icon={<Film size={26} strokeWidth={1.5} />} title="Tu primer video empieza aquí">
          <p>Crea un proyecto, trae un video y pídele a Claude que lo edite con tu estilo.</p>
          <button className="btn primary" onClick={() => set({ sheet: 'new' })}><Plus size={15} /> Nuevo proyecto</button>
        </Empty>
      ) : (
        <div className="card-grid">
          {projects.map((p) => (
            <article key={p.id} className="project-card" onClick={() => void openProject(p.id).catch(fail)}>
              <div className="project-cover">
                {p.cover ? <img src={mediaUrl(p.cover)} alt="" onError={(e) => { e.currentTarget.style.display = 'none' }} /> : null}
                <span className="badge">{p.format.name}</span>
                {p.duration > 0 && <span className="badge right">{fmtTime(p.duration)}</span>}
              </div>
              <div className="project-meta">
                <div>
                  <h3>{p.name}</h3>
                  <small>{timeAgo(p.updatedAt)} · {p.clips} clips</small>
                </div>
                {confirm === p.id ? (
                  <button className="btn danger small" onClick={(e) => { e.stopPropagation(); void remove(p.id) }}>Eliminar</button>
                ) : (
                  <button className="icon-btn ghost" aria-label="Eliminar proyecto" onClick={(e) => { e.stopPropagation(); setConfirm(p.id) }}><Trash2 size={14} /></button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
