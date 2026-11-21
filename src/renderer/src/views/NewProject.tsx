import { useEffect, useState } from 'react'
import { Clapperboard, Sparkles, Upload, Wand2 } from 'lucide-react'
import { FORMATS } from '@shared/presets'
import type { Project, SavedRecipe } from '@shared/types'
import { rpc, useApp } from '../store'
import { Field, Segmented, Sheet, Toggle } from '../ui/kit'
import { AnimFormatCover, StyleCover } from '../ui/StylePreview'

export function FormatTile({ format, active, onClick }: { format: (typeof FORMATS)[number]; active: boolean; onClick: () => void }) {
  const max = 44
  const scale = max / Math.max(format.width, format.height)
  return (
    <button className={`format-tile ${active ? 'on' : ''}`} onClick={onClick} type="button">
      <span className="format-shape"><i style={{ width: format.width * scale, height: format.height * scale }} /></span>
      <strong>{format.name}</strong>
      <small>{format.width > format.height ? `${format.width}×${format.height}` : `${format.width}×${format.height}`}</small>
    </button>
  )
}

const DURATIONS = [20, 30, 45, 60, 90]
const ANIM_ASPECTS = [{ id: 'reel', label: 'Vertical 9:16' }, { id: 'youtube', label: 'Horizontal 16:9' }, { id: 'square', label: 'Cuadrado 1:1' }]

/** Crear un video animado desde un formato: con Claude a partir de un tema, o desde la plantilla sin gastar tokens. */
function AnimatedProjectSheet({ onClose, modeSwitch, initialFormat }: { onClose: () => void; modeSwitch: React.ReactNode; initialFormat?: string }) {
  const { animFormats, brands, openProject, fail, settings, notify } = useApp()
  const [formatId, setFormatId] = useState(initialFormat ?? animFormats[0]?.id)
  const [topic, setTopic] = useState('')
  const [duration, setDuration] = useState(30)
  const [aspect, setAspect] = useState('reel')
  const [voice, setVoice] = useState(true)
  const [brandId, setBrandId] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const format = animFormats.find((f) => f.id === formatId)

  const create = async (withClaude: boolean) => {
    if (!format) return
    if (withClaude && !topic.trim()) return fail(new Error('Escribe de qué trata el video'))
    setBusy(true)
    try {
      const name = topic.trim() ? topic.trim().replace(/[.?!¿¡]/g, '').slice(0, 48) : `${format.name} (plantilla)`
      const project = await rpc<Project>('projects.create', name, { formatId: aspect, brandId })
      await rpc('anim.setup', project.id, format.id, voice)
      await openProject(project.id)
      onClose()
      if (withClaude) {
        const prompt = `Crea un video animado con el formato «${format.name}» sobre: ${topic.trim()}\nDuración aproximada: ${duration} s.${voice ? ' Hay voz de borrador: la narración de cada escena se dice en voz alta.' : ' Sin voz: el texto en pantalla cuenta la historia.'}`
        await rpc('agents.start', { projectId: project.id, prompt, planFirst: settings?.planFirst })
      } else {
        notify('Grabando las escenas de la plantilla…')
        void rpc('anim.useTemplate', project.id, format.id, voice).then(() => notify('Plantilla lista: cámbiala con Claude o desde Escenas')).catch(fail)
      }
    } catch (err) {
      fail(err)
      setBusy(false)
    }
  }

  return (
    <Sheet title="Nuevo proyecto" subtitle="Elige un formato animado: Claude escribe el guion y programa cada escena." onClose={onClose} wide
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <span className="grow" />
        <button className="btn" disabled={busy || !format} onClick={() => void create(false)} title="Empieza con las escenas de ejemplo del formato, sin usar a Claude"><Clapperboard size={14} /> Usar la plantilla</button>
        <button className="btn primary" disabled={busy || !format || !topic.trim()} onClick={() => void create(true)}><Wand2 size={14} /> Crear con Claude</button>
      </>}>
      {modeSwitch}
      <div className="form-section">
        <h4>Formato animado</h4>
        <div className="anim-chooser">
          {animFormats.map((f) => (
            <button key={f.id} type="button" className={`style-tile ${formatId === f.id ? 'on' : ''}`} onClick={() => setFormatId(f.id)}>
              <AnimFormatCover format={f} compact />
              <strong>{f.name}</strong>
              <small className="tile-detail">{f.tags.join(' · ')}</small>
            </button>
          ))}
        </div>
        {format && <p className="muted small-print">{format.description}</p>}
      </div>
      <Field label="¿De qué trata?">
        <textarea rows={3} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Qué es un agente de IA y por qué le ahorra horas a un negocio" />
      </Field>
      <div className="row-2">
        <div className="form-section">
          <h4>Duración</h4>
          <div className="pill-row">{DURATIONS.map((d) => <button key={d} type="button" className={`pill ${duration === d ? 'on' : ''}`} onClick={() => setDuration(d)}>{d} s</button>)}</div>
        </div>
        <div className="form-section">
          <h4>Proporción</h4>
          <div className="pill-row">{ANIM_ASPECTS.map((a) => <button key={a.id} type="button" className={`pill ${aspect === a.id ? 'on' : ''}`} onClick={() => setAspect(a.id)}>{a.label}</button>)}</div>
        </div>
      </div>
      <Toggle checked={voice} onChange={setVoice} label="Voz de borrador" detail="La voz del Mac lee la narración para medir los tiempos. Luego la puedes reemplazar por la tuya." />
      <div className="form-section">
        <h4>Marca</h4>
        <div className="pill-row">
          <button type="button" className={`pill ${!brandId ? 'on' : ''}`} onClick={() => setBrandId(undefined)}>Sin marca</button>
          {brands.map((b) => <button key={b.id} type="button" className={`pill ${brandId === b.id ? 'on' : ''}`} onClick={() => setBrandId(b.id)}>{b.name}</button>)}
        </div>
      </div>
    </Sheet>
  )
}

export function NewProjectSheet({ onClose, recipe }: { onClose: () => void; recipe?: SavedRecipe }) {
  const preset = useApp((s) => s.newProjectPreset)
  const [mode, setMode] = useState<'edit' | 'anim'>(recipe ? 'edit' : preset?.mode ?? 'edit')
  const close = () => { useApp.getState().set({ newProjectPreset: null }); onClose() }
  const modeSwitch = (
    <Segmented value={mode} onChange={setMode} options={[
      { id: 'edit', label: <><Upload size={13} /> Editar mis videos</> },
      { id: 'anim', label: <><Sparkles size={13} /> Crear un video animado</> }
    ]} />
  )
  if (mode === 'anim') return <AnimatedProjectSheet onClose={close} modeSwitch={modeSwitch} initialFormat={preset?.animFormatId} />
  return <EditProjectSheet onClose={close} recipe={recipe} modeSwitch={recipe ? null : modeSwitch} />
}

function EditProjectSheet({ onClose, recipe, modeSwitch }: { onClose: () => void; recipe?: SavedRecipe; modeSwitch: React.ReactNode }) {
  const { styles, brands, recipes, openProject, fail, settings } = useApp()
  const [name, setName] = useState('')
  const [formatId, setFormatId] = useState(recipe?.formatId ?? 'reel')
  const [styleId, setStyleId] = useState<string | undefined>(recipe?.styleId)
  const [brandId, setBrandId] = useState<string | undefined>(recipe?.brandId)
  const [brief, setBrief] = useState(recipe?.brief ?? '')
  const [files, setFiles] = useState<string[]>([])
  const [start, setStart] = useState(!!recipe)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (files.length && !name) setName(files[0].split('/').pop()!.replace(/\.[^.]+$/, ''))
  }, [files, name])

  const applyRecipe = (r: SavedRecipe) => {
    setFormatId(r.formatId); setStyleId(r.styleId); setBrandId(r.brandId); setBrief(r.brief); setStart(true)
  }

  const create = async () => {
    setBusy(true)
    try {
      const project = await rpc<Project>('projects.create', name.trim() || 'Proyecto sin título', { formatId, styleId, brandId })
      if (files.length) await rpc('media.import', project.id, files)
      await openProject(project.id)
      onClose()
      if (start && files.length) {
        const style = styles.find((s) => s.id === styleId)
        const prompt = brief.trim() || (style ? `Edita este material con el estilo ${style.name}.` : 'Edita este material y entrégame un primer corte.')
        await rpc('agents.start', { projectId: project.id, prompt, planFirst: settings?.planFirst })
      }
    } catch (err) {
      fail(err)
      setBusy(false)
    }
  }

  return (
    <Sheet title="Nuevo proyecto" subtitle="Trae tu material: elige dónde se publica, cómo se edita y para qué marca." onClose={onClose} wide
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy} onClick={() => void create()}>{start && files.length ? <><Wand2 size={14} /> Crear y editar con Claude</> : 'Crear proyecto'}</button>
      </>}>
      {modeSwitch}
      <div className={`dropzone ${dragging ? 'over' : ''} ${files.length ? 'has-files' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          setFiles([...files, ...[...e.dataTransfer.files].map((f) => window.montaje.pathForFile(f))])
        }}
        onClick={async () => { const picked = await rpc<string[]>('media.pick'); if (picked.length) setFiles([...files, ...picked]) }}
        role="button" tabIndex={0}>
        <Upload size={20} strokeWidth={1.6} />
        {files.length ? <span><strong>{files.length} {files.length === 1 ? 'archivo' : 'archivos'}</strong>: {files.map((f) => f.split('/').pop()).join(', ')}</span> : <span><strong>Arrastra tus videos aquí</strong> o haz clic para elegirlos</span>}
      </div>

      {recipes.length > 0 && (
        <div className="form-section">
          <h4>Recetas</h4>
          <div className="pill-row">
            {recipes.map((r) => <button key={r.id} type="button" className="pill" onClick={() => applyRecipe(r)}>{r.name}</button>)}
          </div>
        </div>
      )}

      <Field label="Nombre">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Reel de lanzamiento" />
      </Field>

      <div className="form-section">
        <h4>Formato</h4>
        <div className="format-grid">
          {FORMATS.map((f) => <FormatTile key={f.id} format={f} active={f.id === formatId} onClick={() => setFormatId(f.id)} />)}
        </div>
      </div>

      <div className="form-section">
        <h4>Estilo</h4>
        <div className="style-chooser">
          <button type="button" className={`style-tile plain ${!styleId ? 'on' : ''}`} onClick={() => setStyleId(undefined)}><strong>Sin estilo</strong><small>Claude usa su criterio</small></button>
          {styles.map((s) => (
            <button key={s.id} type="button" className={`style-tile ${styleId === s.id ? 'on' : ''}`} onClick={() => setStyleId(s.id)}>
              <StyleCover style={s} compact />
              <strong>{s.name}</strong>
            </button>
          ))}
        </div>
      </div>

      <div className="form-section">
        <h4>Marca</h4>
        <div className="pill-row">
          <button type="button" className={`pill ${!brandId ? 'on' : ''}`} onClick={() => setBrandId(undefined)}>Sin marca</button>
          {brands.map((b) => <button key={b.id} type="button" className={`pill ${brandId === b.id ? 'on' : ''}`} onClick={() => setBrandId(b.id)}>{b.name}</button>)}
        </div>
      </div>

      <Toggle checked={start} onChange={setStart} label="Empezar a editar con Claude" detail="Claude analiza el material y te propone un plan." />
      {start && (
        <Field label="¿Qué quieres lograr?">
          <textarea rows={2} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Reel de 45 segundos con la mejor parte. Empieza con la frase más fuerte." />
        </Field>
      )}
    </Sheet>
  )
}
