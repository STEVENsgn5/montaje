import { useMemo, useState } from 'react'
import { Copy, Layers, Palette, Plus, Sparkles, Star, Trash2, Wand2 } from 'lucide-react'
import { CAPTION_PRESETS, FORMATS, findFormat, learnStylePrompt } from '@shared/presets'
import type { Asset, Brand, Project, SavedRecipe, Style, StyleParams } from '@shared/types'
import { rpc, useApp } from '../store'
import { Empty, Field, Sheet, Slider, Toggle } from '../ui/kit'
import { ExamplesSection, StyleCover } from '../ui/StylePreview'
import { NewProjectSheet } from './NewProject'

const DEFAULT_PARAMS: StyleParams = {
  pace: { targetShot: 4, removeSilences: true, silenceMin: 0.4, padding: 0.08, removeFillers: true },
  captions: 'impacto', zooms: { enabled: false, every: 6, amount: 1.1 }, broll: { enabled: false, every: 10, prompt: '' },
  transition: 'cut', music: { enabled: false, mood: '', level: 0.12 }
}

const BLANK_STYLE: Style = {
  id: '', name: '', description: '', collection: 'Mis estilos', favorite: false, accent: '#0A84FF', formats: ['reel'], params: DEFAULT_PARAMS,
  skill: '# Nombre del estilo\n\nDescribe cómo debe editar Claude: estructura, ritmo, qué conservar y qué evitar.\n\n## Estructura\n- \n\n## Ritmo\n- \n\n## Evita\n- ', updatedAt: 0
}

const BLANK_BRAND: Brand = { id: '', name: '', description: '', colors: [], fonts: [], rules: '', favorite: false, updatedAt: 0 }

function StyleCard({ style }: { style: Style }) {
  const { set, loadLibrary, fail } = useApp()
  const toggleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      await rpc('library.saveStyle', { ...style, favorite: !style.favorite })
      await loadLibrary()
    } catch (err) { fail(err) }
  }
  return (
    <article className="style-card" onClick={() => set({ sheet: { kind: 'style', style } })}>
      <StyleCover style={style}>
        <button className={`star ${style.favorite ? 'on' : ''}`} onClick={(e) => void toggleFavorite(e)} aria-label="Favorito"><Star size={14} fill={style.favorite ? 'currentColor' : 'none'} /></button>
      </StyleCover>
      <div className="style-meta">
        <h3>{style.name}</h3>
        <p>{style.description}</p>
        <div className="tag-row">{style.formats.slice(0, 3).map((f) => <span key={f} className="tag">{findFormat(f).name}</span>)}</div>
      </div>
    </article>
  )
}

export function StylesView() {
  const { styles, set, openProject, fail } = useApp()
  const [learning, setLearning] = useState(false)
  const learn = async () => {
    setLearning(true)
    try {
      const [path] = await rpc<string[]>('media.pick')
      if (!path) return
      const name = path.split('/').pop()!.replace(/\.[^.]+$/, '')
      const project = await rpc<Project>('projects.create', `Referencia: ${name}`, { formatId: 'youtube' })
      const [asset] = await rpc<Asset[]>('media.import', project.id, [path])
      if (asset.kind !== 'video') throw new Error('Elige un video para aprender su estilo')
      if (asset.height > asset.width) await rpc('projects.apply', project.id, [{ op: 'set_format', args: { formatId: 'reel' } }], 'Formato de la referencia')
      await openProject(project.id)
      await rpc('agents.start', { projectId: project.id, prompt: learnStylePrompt(asset.id), planFirst: false })
    } catch (err) { fail(err) } finally { setLearning(false) }
  }
  const groups = useMemo(() => {
    const map = new Map<string, Style[]>()
    for (const s of styles) map.set(s.collection, [...(map.get(s.collection) ?? []), s])
    return [...map.entries()]
  }, [styles])
  return (
    <div className="page">
      <header className="page-head">
        <div className="drag-spacer" />
        <div>
          <h1>Estilos</h1>
          <p>Le enseñan a Claude cómo editar. Pasa el cursor por una tarjeta para ver su video de ejemplo.</p>
        </div>
        <button className="btn" disabled={learning} onClick={() => void learn()}><Wand2 size={14} /> Aprender de un video</button>
        <button className="btn primary" onClick={() => set({ sheet: { kind: 'style', style: BLANK_STYLE } })}><Plus size={15} /> Nuevo estilo</button>
      </header>
      {groups.length === 0 && <Empty icon={<Sparkles size={26} strokeWidth={1.5} />} title="Aún no hay estilos" />}
      {groups.map(([collection, list]) => (
        <section key={collection} className="group">
          <h2>{collection}</h2>
          <div className="card-grid">{list.map((s) => <StyleCard key={s.id} style={s} />)}</div>
        </section>
      ))}
    </div>
  )
}

export function StyleSheet({ style, onClose }: { style: Style; onClose: () => void }) {
  const { loadLibrary, fail } = useApp()
  const [draft, setDraft] = useState<Style>(style)
  const [confirming, setConfirming] = useState(false)
  const isNew = !style.id
  const p = draft.params
  const setParams = (patch: Partial<StyleParams>) => setDraft({ ...draft, params: { ...p, ...patch } })
  const save = async () => {
    try {
      if (!draft.name.trim()) throw new Error('Ponle un nombre al estilo')
      await rpc('library.saveStyle', draft)
      await loadLibrary()
      onClose()
    } catch (err) { fail(err) }
  }
  const remove = async () => {
    await rpc('library.deleteStyle', style.id)
    await loadLibrary()
    onClose()
  }
  const duplicate = async () => {
    await rpc('library.duplicateStyle', style.id)
    await loadLibrary()
    onClose()
  }
  const noop = () => undefined
  return (
    <Sheet title={isNew ? 'Nuevo estilo' : draft.name} subtitle="Claude lee estas instrucciones cada vez que edita con este estilo." onClose={onClose} wide
      footer={<>
        {!isNew && (confirming
          ? <button className="btn danger" onClick={() => void remove()}>Confirmar eliminación</button>
          : <button className="btn ghost" onClick={() => setConfirming(true)}><Trash2 size={14} /> Eliminar</button>)}
        {!isNew && <button className="btn ghost" onClick={() => void duplicate()}><Copy size={14} /> Duplicar</button>}
        <span className="grow" />
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={() => void save()}>Guardar</button>
      </>}>
      <ExamplesSection style={draft} onChange={(examples) => setDraft((d) => ({ ...d, examples }))} />
      <div className="two-col">
        <div className="col">
          <Field label="Nombre"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Reel para clientes" /></Field>
          <Field label="Descripción"><input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="Para qué sirve este estilo" /></Field>
          <div className="row-2">
            <Field label="Colección"><input value={draft.collection} onChange={(e) => setDraft({ ...draft, collection: e.target.value })} /></Field>
            <Field label="Color"><input type="color" value={draft.accent} onChange={(e) => setDraft({ ...draft, accent: e.target.value })} /></Field>
          </div>
          <div className="form-section">
            <h4>Formatos</h4>
            <div className="pill-row">
              {FORMATS.map((f) => {
                const on = draft.formats.includes(f.id)
                return <button key={f.id} type="button" className={`pill ${on ? 'on' : ''}`} onClick={() => setDraft({ ...draft, formats: on ? draft.formats.filter((x) => x !== f.id) : [...draft.formats, f.id] })}>{f.name}</button>
              })}
            </div>
          </div>
          <div className="form-section">
            <h4>Ritmo</h4>
            <Slider label="Duración media del plano" value={p.pace.targetShot} min={1} max={15} step={0.5} format={(v) => `${v} s`} onInput={(v) => setParams({ pace: { ...p.pace, targetShot: v } })} onCommit={noop} />
            <Toggle checked={p.pace.removeSilences} onChange={(v) => setParams({ pace: { ...p.pace, removeSilences: v } })} label="Quitar silencios" />
            <Toggle checked={p.pace.removeFillers} onChange={(v) => setParams({ pace: { ...p.pace, removeFillers: v } })} label="Quitar muletillas" />
          </div>
          <div className="form-section">
            <h4>Subtítulos</h4>
            <div className="pill-row">
              <button type="button" className={`pill ${!p.captions ? 'on' : ''}`} onClick={() => setParams({ captions: undefined })}>Ninguno</button>
              {Object.keys(CAPTION_PRESETS).map((k) => <button key={k} type="button" className={`pill ${p.captions === k ? 'on' : ''}`} onClick={() => setParams({ captions: k })}>{k[0].toUpperCase() + k.slice(1)}</button>)}
            </div>
          </div>
          <div className="form-section">
            <h4>Movimiento</h4>
            <Toggle checked={p.zooms.enabled} onChange={(v) => setParams({ zooms: { ...p.zooms, enabled: v } })} label="Zooms automáticos" />
            {p.zooms.enabled && <Slider label="Un zoom cada" value={p.zooms.every} min={2} max={30} step={1} format={(v) => `${v} s`} onInput={(v) => setParams({ zooms: { ...p.zooms, every: v } })} onCommit={noop} />}
            <Toggle checked={p.broll.enabled} onChange={(v) => setParams({ broll: { ...p.broll, enabled: v } })} label="Imágenes generadas" />
            {p.broll.enabled && <Field label="Cómo deben verse"><input value={p.broll.prompt} onChange={(e) => setParams({ broll: { ...p.broll, prompt: e.target.value } })} placeholder="Fotografía vertical, luz natural, sin texto" /></Field>}
          </div>
        </div>
        <div className="col">
          <Field label="Instrucciones (SKILL.md)" hint="Escribe como le explicarías a un editor. Lo específico funciona mejor que lo general.">
            <textarea className="code" rows={26} value={draft.skill} onChange={(e) => setDraft({ ...draft, skill: e.target.value })} />
          </Field>
        </div>
      </div>
    </Sheet>
  )
}

export function BrandsView() {
  const { brands, set } = useApp()
  return (
    <div className="page">
      <header className="page-head">
        <div className="drag-spacer" />
        <div>
          <h1>Marcas</h1>
          <p>Reglas que Claude no puede romper, sin importar el estilo.</p>
        </div>
        <button className="btn primary" onClick={() => set({ sheet: { kind: 'brand', brand: BLANK_BRAND } })}><Plus size={15} /> Nueva marca</button>
      </header>
      {brands.length === 0 && <Empty icon={<Palette size={26} strokeWidth={1.5} />} title="Aún no hay marcas" />}
      <div className="card-grid brands">
        {brands.map((b) => (
          <article key={b.id} className="brand-card" onClick={() => set({ sheet: { kind: 'brand', brand: b } })}>
            <div className="swatches">
              {b.colors.length ? b.colors.slice(0, 5).map((c) => <i key={c} style={{ background: c }} />) : <i className="none" />}
            </div>
            <h3>{b.name}</h3>
            <p>{b.description}</p>
            <small>{b.rules.split('\n').filter(Boolean).length} reglas</small>
          </article>
        ))}
      </div>
    </div>
  )
}

export function BrandSheet({ brand, onClose }: { brand: Brand; onClose: () => void }) {
  const { loadLibrary, fail } = useApp()
  const [draft, setDraft] = useState(brand)
  const [confirming, setConfirming] = useState(false)
  const save = async () => {
    try {
      if (!draft.name.trim()) throw new Error('Ponle un nombre a la marca')
      await rpc('library.saveBrand', draft)
      await loadLibrary()
      onClose()
    } catch (err) { fail(err) }
  }
  const remove = async () => {
    await rpc('library.deleteBrand', brand.id)
    await loadLibrary()
    onClose()
  }
  return (
    <Sheet title={brand.id ? draft.name : 'Nueva marca'} onClose={onClose}
      footer={<>
        {brand.id && (confirming
          ? <button className="btn danger" onClick={() => void remove()}>Confirmar eliminación</button>
          : <button className="btn ghost" onClick={() => setConfirming(true)}><Trash2 size={14} /> Eliminar</button>)}
        <span className="grow" />
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={() => void save()}>Guardar</button>
      </>}>
      <Field label="Nombre"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
      <Field label="Descripción"><input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Field>
      <div className="form-section">
        <h4>Colores</h4>
        <div className="color-row">
          {draft.colors.map((c, i) => (
            <span key={i} className="color-chip">
              <input type="color" aria-label={`Color ${i + 1}`} value={c} onChange={(e) => setDraft({ ...draft, colors: draft.colors.map((x, k) => (k === i ? e.target.value : x)) })} />
              <button type="button" onClick={() => setDraft({ ...draft, colors: draft.colors.filter((_, k) => k !== i) })} aria-label="Quitar color">×</button>
            </span>
          ))}
          <button type="button" className="pill" onClick={() => setDraft({ ...draft, colors: [...draft.colors, '#0A84FF'] })}><Plus size={12} /> Color</button>
        </div>
      </div>
      <Field label="Tipografías" hint="Separadas por comas. Deben estar instaladas en este Mac."><input value={draft.fonts.join(', ')} onChange={(e) => setDraft({ ...draft, fonts: e.target.value.split(',').map((f) => f.trim()).filter(Boolean) })} /></Field>
      <Field label="Reglas" hint="Claude las aplica por encima de cualquier estilo.">
        <textarea rows={8} value={draft.rules} onChange={(e) => setDraft({ ...draft, rules: e.target.value })} placeholder={'- Nunca uses el logo sobre fondos claros\n- No prometas resultados'} />
      </Field>
    </Sheet>
  )
}

export function RecipesView() {
  const { recipes, styles, brands, set, fail } = useApp()
  const [draft, setDraft] = useState<SavedRecipe | null>(null)
  const [using, setUsing] = useState<SavedRecipe | null>(null)
  const save = async () => {
    try {
      if (!draft?.name.trim()) throw new Error('Ponle un nombre a la receta')
      set({ recipes: await rpc<SavedRecipe[]>('library.saveRecipe', draft) })
      setDraft(null)
    } catch (err) { fail(err) }
  }
  const remove = async (id: string) => { set({ recipes: await rpc<SavedRecipe[]>('library.deleteRecipe', id) }); setDraft(null) }
  return (
    <div className="page">
      <header className="page-head">
        <div className="drag-spacer" />
        <div>
          <h1>Recetas</h1>
          <p>Formato + estilo + marca + indicación, listos para usar con un clic.</p>
        </div>
        <button className="btn primary" onClick={() => setDraft({ id: '', name: '', formatId: 'reel', brief: '', favorite: false })}><Plus size={15} /> Nueva receta</button>
      </header>
      {recipes.length === 0 ? (
        <Empty icon={<Layers size={26} strokeWidth={1.5} />} title="Guarda tu forma de trabajar">
          <p>Por ejemplo: Reel + Reel dinámico + ProAlFit + “máximo 40 segundos”.</p>
        </Empty>
      ) : (
        <div className="list">
          {recipes.map((r) => (
            <div key={r.id} className="list-row" onClick={() => setDraft(r)} role="button" tabIndex={0}>
              <div className="grow">
                <strong>{r.name}</strong>
                <small>{[findFormat(r.formatId).name, styles.find((s) => s.id === r.styleId)?.name, brands.find((b) => b.id === r.brandId)?.name].filter(Boolean).join(' · ')}</small>
              </div>
              <button className="btn small" onClick={(e) => { e.stopPropagation(); setUsing(r) }}>Usar</button>
            </div>
          ))}
        </div>
      )}
      {using && <NewProjectSheet recipe={using} onClose={() => setUsing(null)} />}
      {draft && (
        <Sheet title={draft.id ? draft.name : 'Nueva receta'} onClose={() => setDraft(null)}
          footer={<>
            {draft.id && <button className="btn ghost" onClick={() => void remove(draft.id)}><Trash2 size={14} /> Eliminar</button>}
            <span className="grow" />
            <button className="btn" onClick={() => setDraft(null)}>Cancelar</button>
            <button className="btn primary" onClick={() => void save()}>Guardar</button>
          </>}>
          <Field label="Nombre"><input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Reel ProAlFit" /></Field>
          <div className="row-3">
            <Field label="Formato"><select value={draft.formatId} onChange={(e) => setDraft({ ...draft, formatId: e.target.value })}>{FORMATS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
            <Field label="Estilo"><select value={draft.styleId ?? ''} onChange={(e) => setDraft({ ...draft, styleId: e.target.value || undefined })}><option value="">Sin estilo</option>{styles.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
            <Field label="Marca"><select value={draft.brandId ?? ''} onChange={(e) => setDraft({ ...draft, brandId: e.target.value || undefined })}><option value="">Sin marca</option>{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          </div>
          <Field label="Indicación"><textarea rows={3} value={draft.brief} onChange={(e) => setDraft({ ...draft, brief: e.target.value })} placeholder="Máximo 40 segundos. Termina invitando a escribir por WhatsApp." /></Field>
        </Sheet>
      )}
    </div>
  )
}
