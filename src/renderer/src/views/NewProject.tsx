import { useEffect, useState } from 'react'
import { Upload, Wand2 } from 'lucide-react'
import { FORMATS } from '@shared/presets'
import type { Project, SavedRecipe } from '@shared/types'
import { rpc, useApp } from '../store'
import { Field, Sheet, Toggle } from '../ui/kit'
import { StyleCover } from '../ui/StylePreview'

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

export function NewProjectSheet({ onClose, recipe }: { onClose: () => void; recipe?: SavedRecipe }) {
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
    <Sheet title="Nuevo proyecto" subtitle="Elige dónde se publica, cómo se edita y para qué marca." onClose={onClose} wide
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy} onClick={() => void create()}>{start && files.length ? <><Wand2 size={14} /> Crear y editar con Claude</> : 'Crear proyecto'}</button>
      </>}>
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
