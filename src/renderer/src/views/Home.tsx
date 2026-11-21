import { useState } from 'react'
import { Clapperboard, Film, Layers, Palette, Plus, Settings as Gear, Shapes, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { fmtTime } from '@shared/timeline'
import { mediaUrl } from '../engine/compositor'
import { rpc, useApp, type Section } from '../store'
import { Empty, timeAgo } from '../ui/kit'
import { AnimFormatCover } from '../ui/StylePreview'
import { BrandsView, RecipesView, StylesView } from './Library'
import { SettingsView } from './SettingsView'

const NAV: { id: Section; label: string; icon: typeof Film }[] = [
  { id: 'projects', label: 'Proyectos', icon: Clapperboard },
  { id: 'animations', label: 'Animaciones', icon: Shapes },
  { id: 'styles', label: 'Estilos', icon: Sparkles },
  { id: 'brands', label: 'Marcas', icon: Palette },
  { id: 'recipes', label: 'Recetas', icon: Layers }
]

/** Logotipo de RawCut: el de .RAW (punto azul, RAW en ExtraBold) con CUT donde va BGA. */
export function Wordmark({ size = 17 }: { size?: number }) {
  return (
    <span className="wordmark" style={{ fontSize: size }} aria-label="RawCut">
      <i className="wordmark-dot" /><b>RAW</b><span>CUT</span>
    </span>
  )
}

export function Home() {
  const { section, set } = useApp()
  return (
    <div className="home">
      <aside className="sidebar">
        <div className="sidebar-brand"><Wordmark /></div>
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
        {section === 'animations' && <AnimationsView />}
        {section === 'styles' && <StylesView />}
        {section === 'brands' && <BrandsView />}
        {section === 'recipes' && <RecipesView />}
        {section === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

/** Galería de formatos animados con su video de ejemplo. */
function AnimationsView() {
  const { animFormats, set } = useApp()
  const start = (animFormatId: string) => set({ newProjectPreset: { mode: 'anim', animFormatId }, sheet: 'new' })
  return (
    <div className="page">
      <header className="page-head">
        <div className="drag-spacer" />
        <div>
          <h1>Animaciones</h1>
          <p>Formatos para crear videos animados desde cero. Pasa el cursor para ver el ejemplo de cada uno.</p>
        </div>
      </header>
      <div className="card-grid">
        {animFormats.map((f) => (
          <article key={f.id} className="style-card" onClick={() => start(f.id)}>
            <AnimFormatCover format={f} />
            <div className="style-meta">
              <h3>{f.name}</h3>
              <p>{f.description}</p>
              <div className="tag-row">{f.tags.map((t) => <span key={t} className="tag">{t}</span>)}</div>
              <button className="btn small primary anim-start" onClick={(e) => { e.stopPropagation(); start(f.id) }}><Wand2 size={12} /> Crear video</button>
            </div>
          </article>
        ))}
      </div>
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
          <button className="project-card new-card" onClick={() => set({ sheet: 'new' })}>
            <span className="new-plus"><Plus size={26} /></span>
            <strong>Crear proyecto</strong>
            <small>Arrastra un video o elige un formato</small>
          </button>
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
