import { useState } from 'react'
import { produce } from 'immer'
import { FolderOpen, ScanFace, UserRound } from 'lucide-react'
import { applyOps } from '@shared/ops'
import { CAPTION_PRESETS, FONTS, NEUTRAL_COLOR } from '@shared/presets'
import { clipEnd, findClip, fmtTime, projectDuration } from '@shared/timeline'
import type { CaptionClip, Clip, ImageClip, MatteEffect, OpCall, TextClip, VideoClip } from '@shared/types'
import { player } from '../engine/player'
import { rpc, useApp, type InspectorTab } from '../store'
import { Field, Slider, Toggle } from '../ui/kit'

/** Durante el arrastre se previsualiza localmente; al soltar se guarda como una sola acción. */
function usePreview() {
  const { project, edit } = useApp()
  return {
    preview: (calls: OpCall[]) => {
      if (!project) return
      player.setProject(produce(project, (d) => { applyOps(d, calls, { id: () => 'tmp', author: 'Tú' }) }))
    },
    commit: (calls: OpCall[], label: string) => void edit(calls, label)
  }
}

function Group({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return <section className="ins-group"><div className="ins-group-head"><h4>{title}</h4>{action}</div>{children}</section>
}

function Num({ label, value, min, max, step, format, op, field, clipId }: { label: string; value: number; min: number; max: number; step: number; format?: (v: number) => string; op: string; field: string; clipId: string }) {
  const [draft, setDraft] = useState<number | null>(null)
  const { preview, commit } = usePreview()
  const call = (v: number): OpCall => ({ op, args: { clipId, [field]: v } })
  return <Slider label={label} value={draft ?? value} min={min} max={max} step={step} format={format}
    onInput={(v) => { setDraft(v); preview([call(v)]) }}
    onCommit={(v) => { setDraft(null); commit([call(v)], `Ajustar ${label.toLowerCase()}`) }} />
}

const pct = (v: number) => `${Math.round(v * 100)} %`
const sec = (v: number) => `${v.toFixed(2)} s`

function tabsFor(clip: Clip): { id: InspectorTab; label: string }[] {
  if (clip.type === 'video') return [{ id: 'video', label: 'Video' }, { id: 'audio', label: 'Audio' }, { id: 'speed', label: 'Velocidad' }, { id: 'animation', label: 'Animación' }, { id: 'adjust', label: 'Ajustes' }]
  if (clip.type === 'image') return [{ id: 'video', label: 'Imagen' }, { id: 'animation', label: 'Animación' }, { id: 'adjust', label: 'Ajustes' }]
  if (clip.type === 'audio') return [{ id: 'audio', label: 'Audio' }, { id: 'speed', label: 'Velocidad' }]
  if (clip.type === 'text') return [{ id: 'text', label: 'Texto' }, { id: 'animation', label: 'Animación' }]
  return [{ id: 'captions', label: 'Subtítulos' }]
}

function VisualBasics({ clip }: { clip: VideoClip | ImageClip }) {
  const { project, edit, fail, notify } = useApp()
  const [busy, setBusy] = useState<string | null>(null)
  const t = clip.transform
  const matte = clip.mask?.type === 'matte' ? clip.mask : null
  const shape = clip.mask?.type === 'shape' ? clip.mask : null
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key)
    try { await fn(); notify('Listo') } catch (err) { fail(err) } finally { setBusy(null) }
  }
  const setEffect = (effect: MatteEffect) => {
    if (matte) void edit([{ op: 'set_mask', args: { clipId: clip.id, mask: { ...matte, effect } } }], 'Cambiar efecto de fondo')
    else void run('matte', () => rpc('media.matte', project!.id, clip.id, 'person', effect))
  }
  return (
    <>
      <Group title="Básico" action={<button className="link-btn" onClick={() => void edit([{ op: 'set_transform', args: { clipId: clip.id, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, keyframes: [] } }], 'Restablecer transformación')}>Restablecer</button>}>
        <Num label="Escala" value={t.scale} min={0.1} max={3} step={0.01} format={pct} op="set_transform" field="scale" clipId={clip.id} />
        <Num label="Posición X" value={t.x} min={-1} max={1} step={0.005} format={pct} op="set_transform" field="x" clipId={clip.id} />
        <Num label="Posición Y" value={t.y} min={-1} max={1} step={0.005} format={pct} op="set_transform" field="y" clipId={clip.id} />
        <Num label="Rotación" value={t.rotation} min={-180} max={180} step={1} format={(v) => `${v}°`} op="set_transform" field="rotation" clipId={clip.id} />
        <Num label="Opacidad" value={t.opacity} min={0} max={1} step={0.01} format={pct} op="set_transform" field="opacity" clipId={clip.id} />
        <div className="seg-row">
          <span>Ajuste al lienzo</span>
          <div className="segmented small">
            {(['cover', 'contain'] as const).map((f) => <button key={f} className={t.fit === f ? 'on' : ''} onClick={() => void edit([{ op: 'set_transform', args: { clipId: clip.id, fit: f } }], 'Cambiar ajuste')}>{f === 'cover' ? 'Llenar' : 'Completo'}</button>)}
          </div>
        </div>
      </Group>

      {clip.type === 'video' && (
        <Group title="Quitar fondo">
          <div className="effect-grid">
            {([['cutout', 'Solo la persona'], ['blur_background', 'Desenfocar fondo'], ['dim_background', 'Oscurecer fondo']] as const).map(([id, label]) => (
              <button key={id} className={`effect ${matte?.effect === id ? 'on' : ''}`} disabled={!!busy} onClick={() => setEffect(id)}><UserRound size={15} />{label}</button>
            ))}
          </div>
          {busy === 'matte' && <small className="muted">Recortando cuadro a cuadro en este Mac…</small>}
          {matte && matte.effect !== 'cutout' && (
            <Slider label="Intensidad" value={matte.amount} min={0} max={1} step={0.01} format={pct} onInput={() => undefined}
              onCommit={(v) => void edit([{ op: 'set_mask', args: { clipId: clip.id, mask: { ...matte, amount: v } } }], 'Intensidad del fondo')} />
          )}
          {matte && <button className="btn ghost small" onClick={() => void edit([{ op: 'set_mask', args: { clipId: clip.id } }], 'Restaurar fondo')}>Restaurar fondo</button>}
        </Group>
      )}

      <Group title="Máscara">
        <div className="pill-row">
          <button className={`pill ${shape?.shape === 'rect' ? 'on' : ''}`} onClick={() => void edit([{ op: 'set_mask', args: { clipId: clip.id, mask: { type: 'shape', shape: 'rect', x: 0.1, y: 0.1, w: 0.8, h: 0.8, feather: 0.02, invert: false } } }], 'Máscara rectangular')}>Rectángulo</button>
          <button className={`pill ${shape?.shape === 'ellipse' ? 'on' : ''}`} onClick={() => void edit([{ op: 'set_mask', args: { clipId: clip.id, mask: { type: 'shape', shape: 'ellipse', x: 0.1, y: 0.2, w: 0.8, h: 0.6, feather: 0.03, invert: false } } }], 'Máscara elíptica')}>Círculo</button>
          {shape && <button className="pill" onClick={() => void edit([{ op: 'set_mask', args: { clipId: clip.id } }], 'Quitar máscara')}>Ninguna</button>}
        </div>
        {shape && <Toggle checked={shape.invert} onChange={(v) => void edit([{ op: 'set_mask', args: { clipId: clip.id, mask: { ...shape, invert: v } } }], 'Invertir máscara')} label="Invertir" />}
      </Group>

      {clip.type === 'video' && (
        <Group title="Encuadre automático">
          <small className="muted">Sigue la cara para que quede centrada en el formato del proyecto.</small>
          <button className="btn wide" disabled={!!busy} onClick={() => void run('reframe', () => rpc('media.reframe', project!.id, clip.id))}>
            <ScanFace size={14} /> {busy === 'reframe' ? 'Siguiendo…' : clip.reframe ? 'Volver a seguir la cara' : 'Seguir la cara'}
          </button>
          {clip.reframe && <button className="btn ghost small" onClick={() => void edit([{ op: 'set_reframe', args: { clipId: clip.id } }], 'Quitar encuadre automático')}>Quitar encuadre automático</button>}
        </Group>
      )}
    </>
  )
}

function Adjust({ clip }: { clip: VideoClip | ImageClip }) {
  const { edit } = useApp()
  const c = { ...NEUTRAL_COLOR, ...clip.color }
  return (
    <Group title="Ajustes de color" action={<button className="link-btn" onClick={() => void edit([{ op: 'set_color', args: { clipId: clip.id, ...NEUTRAL_COLOR } }], 'Restablecer color')}>Restablecer</button>}>
      <Num label="Exposición (estops)" value={c.exposure ?? 0} min={-2} max={2} step={0.05} format={(v) => v.toFixed(2)} op="set_color" field="exposure" clipId={clip.id} />
      <Num label="Altas luces" value={c.highlights ?? 0} min={-1} max={1} step={0.01} format={(v) => v.toFixed(2)} op="set_color" field="highlights" clipId={clip.id} />
      <Num label="Sombras" value={c.shadows ?? 0} min={-1} max={1} step={0.01} format={(v) => v.toFixed(2)} op="set_color" field="shadows" clipId={clip.id} />
      <Num label="Brillo" value={c.brightness} min={0.4} max={1.6} step={0.01} format={pct} op="set_color" field="brightness" clipId={clip.id} />
      <Num label="Contraste" value={c.contrast} min={0.5} max={1.6} step={0.01} format={pct} op="set_color" field="contrast" clipId={clip.id} />
      <Num label="Saturación" value={c.saturation} min={0} max={2} step={0.01} format={pct} op="set_color" field="saturation" clipId={clip.id} />
      <Num label="Temperatura" value={c.temperature} min={-1} max={1} step={0.01} format={(v) => v.toFixed(2)} op="set_color" field="temperature" clipId={clip.id} />
      <Num label="Viñeta" value={c.vignette} min={0} max={1} step={0.01} format={pct} op="set_color" field="vignette" clipId={clip.id} />
    </Group>
  )
}

function AudioTab({ clip }: { clip: VideoClip | Extract<Clip, { type: 'audio' }> }) {
  return (
    <Group title="Volumen">
      <Num label="Volumen" value={clip.volume} min={0} max={2} step={0.01} format={pct} op="set_audio" field="volume" clipId={clip.id} />
      <Num label="Aparecer gradualmente" value={clip.audioFadeIn ?? 0} min={0} max={3} step={0.05} format={sec} op="set_audio" field="audioFadeIn" clipId={clip.id} />
      <Num label="Desaparecer gradualmente" value={clip.audioFadeOut ?? 0} min={0} max={3} step={0.05} format={sec} op="set_audio" field="audioFadeOut" clipId={clip.id} />
    </Group>
  )
}

function SpeedTab({ clip }: { clip: VideoClip | Extract<Clip, { type: 'audio' }> }) {
  const { edit } = useApp()
  return (
    <Group title="Velocidad">
      <div className="pill-row">
        {[0.5, 1, 1.5, 2, 3].map((v) => <button key={v} className={`pill ${Math.abs(clip.speed - v) < 0.01 ? 'on' : ''}`} onClick={() => void edit([{ op: 'set_speed', args: { clipId: clip.id, speed: v } }], `Velocidad ${v}×`)}>{v}×</button>)}
      </div>
      <Num label="Personalizada" value={clip.speed} min={0.25} max={4} step={0.05} format={(v) => `${v.toFixed(2)}×`} op="set_speed" field="speed" clipId={clip.id} />
      <small className="muted">Duración: {sec(clip.duration)}</small>
    </Group>
  )
}

function AnimationTab({ clip }: { clip: Clip }) {
  const { edit } = useApp()
  if (clip.type === 'text') {
    const s = clip.style
    const set = (style: Partial<TextClip['style']>) => void edit([{ op: 'edit_text', args: { clipId: clip.id, style } }], 'Animación del texto')
    return (
      <>
        <Group title="Entrada">
          <div className="pill-row">
            {([['none', 'Ninguna'], ['fade', 'Aparecer'], ['up', 'Subir'], ['pop', 'Rebote'], ['typewriter', 'Máquina de escribir']] as const).map(([id, label]) => (
              <button key={id} className={`pill ${s.animationIn === id ? 'on' : ''}`} onClick={() => set({ animationIn: id })}>{label}</button>
            ))}
          </div>
        </Group>
        <Group title="Salida">
          <div className="pill-row">
            {([['none', 'Ninguna'], ['fade', 'Desaparecer']] as const).map(([id, label]) => <button key={id} className={`pill ${s.animationOut === id ? 'on' : ''}`} onClick={() => set({ animationOut: id })}>{label}</button>)}
          </div>
        </Group>
      </>
    )
  }
  if (clip.type !== 'video' && clip.type !== 'image') return null
  return (
    <>
      <Group title="Transición de entrada">
        <div className="pill-row">
          {([['none', 'Corte'], ['fade', 'Disolver'], ['slide_left', 'Deslizar'], ['slide_up', 'Subir'], ['zoom', 'Zoom'], ['wipe', 'Cortinilla']] as const).map(([id, label]) => (
            <button key={id} className={`pill ${(clip.transitionIn?.type ?? 'none') === id ? 'on' : ''}`} onClick={() => void edit([{ op: 'add_transition', args: { clipId: clip.id, type: id } }], `Transición: ${label}`)}>{label}</button>
          ))}
        </div>
      </Group>
      <Group title="Fundidos">
        <Num label="Aparecer" value={clip.fadeIn ?? 0} min={0} max={3} step={0.05} format={sec} op="set_transform" field="fadeIn" clipId={clip.id} />
        <Num label="Desaparecer" value={clip.fadeOut ?? 0} min={0} max={3} step={0.05} format={sec} op="set_transform" field="fadeOut" clipId={clip.id} />
      </Group>
    </>
  )
}

function TextTab({ clip }: { clip: TextClip }) {
  const { edit } = useApp()
  const { preview, commit } = usePreview()
  const [text, setText] = useState(clip.text)
  const s = clip.style
  const set = (style: Partial<TextClip['style']>, label = 'Ajustar texto') => void edit([{ op: 'edit_text', args: { clipId: clip.id, style } }], label)
  const slide = (field: keyof TextClip['style'], label: string, min: number, max: number, step: number, value: number, format?: (v: number) => string) => (
    <Slider label={label} value={value} min={min} max={max} step={step} format={format}
      onInput={(v) => preview([{ op: 'edit_text', args: { clipId: clip.id, style: { [field]: v } } }])}
      onCommit={(v) => commit([{ op: 'edit_text', args: { clipId: clip.id, style: { [field]: v } } }], `Ajustar ${label.toLowerCase()}`)} />
  )
  return (
    <>
      <Group title="Texto">
        <textarea rows={3} value={text} aria-label="Contenido del texto" onChange={(e) => setText(e.target.value)} onBlur={() => { if (text !== clip.text) void edit([{ op: 'edit_text', args: { clipId: clip.id, text } }], 'Editar texto') }} />
        <Field label="Fuente"><select value={s.font} onChange={(e) => set({ font: e.target.value })}>{FONTS.map((f) => <option key={f} value={f}>{f === 'system-ui' ? 'SF Pro' : f}</option>)}</select></Field>
        <div className="row-2">
          <Field label="Color"><input type="color" value={s.color} onChange={(e) => set({ color: e.target.value })} /></Field>
          <Field label="Fondo"><input type="color" value={s.background ?? '#000000'} onChange={(e) => set({ background: e.target.value })} /></Field>
        </div>
        {s.background && <button className="link-btn" onClick={() => void edit([{ op: 'edit_text', args: { clipId: clip.id, style: { background: undefined } } }], 'Quitar fondo del texto')}>Quitar fondo</button>}
        {slide('size', 'Tamaño', 0.01, 0.2, 0.001, s.size, (v) => `${(v * 100).toFixed(1)} %`)}
        {slide('weight', 'Grosor', 100, 900, 100, s.weight, (v) => String(v))}
        <Toggle checked={s.shadow} onChange={(v) => set({ shadow: v })} label="Sombra" />
        <Toggle checked={s.uppercase} onChange={(v) => set({ uppercase: v })} label="Mayúsculas" />
      </Group>
      <Group title="Posición">
        {slide('x', 'Horizontal', 0, 1, 0.005, s.x, pct)}
        {slide('y', 'Vertical', 0, 1, 0.005, s.y, pct)}
        <div className="segmented small">
          {(['left', 'center', 'right'] as const).map((a) => <button key={a} className={s.align === a ? 'on' : ''} onClick={() => set({ align: a })}>{a === 'left' ? 'Izquierda' : a === 'center' ? 'Centro' : 'Derecha'}</button>)}
        </div>
      </Group>
    </>
  )
}

function CaptionTab({ clip }: { clip: CaptionClip }) {
  const { edit } = useApp()
  const s = clip.style
  const set = (style: Partial<CaptionClip['style']>) => void edit([{ op: 'set_caption_style', args: { style } }], 'Estilo de subtítulos')
  return (
    <Group title="Subtítulos">
      <div className="pill-row">
        {Object.keys(CAPTION_PRESETS).map((k) => <button key={k} className={`pill ${s.preset === k ? 'on' : ''}`} onClick={() => void edit([{ op: 'set_caption_style', args: { preset: k } }], `Subtítulos: ${k}`)}>{k[0].toUpperCase() + k.slice(1)}</button>)}
      </div>
      <Field label="Fuente"><select value={s.font} onChange={(e) => set({ font: e.target.value })}>{FONTS.map((f) => <option key={f} value={f}>{f === 'system-ui' ? 'SF Pro' : f}</option>)}</select></Field>
      <div className="row-2">
        <Field label="Color"><input type="color" value={/^#/.test(s.color) ? s.color : '#ffffff'} onChange={(e) => set({ color: e.target.value })} /></Field>
        <Field label="Resaltado"><input type="color" value={s.highlight} onChange={(e) => set({ highlight: e.target.value })} /></Field>
      </div>
      <Slider label="Tamaño" value={s.size} min={0.015} max={0.08} step={0.001} format={(v) => `${(v * 100).toFixed(1)} %`} onInput={() => undefined} onCommit={(v) => set({ size: v })} />
      <Slider label="Posición" value={s.y} min={0.1} max={0.95} step={0.005} format={pct} onInput={() => undefined} onCommit={(v) => set({ y: v })} />
      <Slider label="Palabras por bloque" value={s.maxWords} min={1} max={12} step={1} format={(v) => String(v)} onInput={() => undefined} onCommit={(v) => set({ maxWords: v })} />
      <Toggle checked={s.uppercase} onChange={(v) => set({ uppercase: v })} label="Mayúsculas" />
      <Toggle checked={s.shadow} onChange={(v) => set({ shadow: v })} label="Sombra" />
    </Group>
  )
}

/** Sin selección, como en CapCut: los datos del proyecto. */
function ProjectDetails() {
  const project = useApp((s) => s.project)!
  const { projects } = useApp()
  const dir = projects.find((p) => p.id === project.id)?.dir
  const f = project.format
  const rows: [string, string][] = [
    ['Nombre', project.name],
    ['Formato', `${f.name} · ${f.platform}`],
    ['Resolución', `${f.width} × ${f.height}`],
    ['Fotogramas', `${f.fps} por segundo`],
    ['Duración', fmtTime(projectDuration(project))],
    ['Medios', String(project.assets.length)],
    ['Clips', String(project.tracks.reduce((n, t) => n + t.clips.length, 0))]
  ]
  return (
    <div className="pane-body inspector">
      <section className="ins-group first">
        <h4>Detalles del proyecto</h4>
        <dl className="details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {dir && <button className="btn small" onClick={() => void rpc('open.path', dir)}><FolderOpen size={13} /> Abrir carpeta</button>}
        <small className="muted">Selecciona un clip en la línea de tiempo para ver sus propiedades.</small>
      </section>
    </div>
  )
}

export function Inspector() {
  const project = useApp((s) => s.project)!
  const selection = useApp((s) => s.selection)
  const selectedCount = useApp((s) => s.selected.length)
  const inspectorTab = useApp((s) => s.inspectorTab)
  const set = useApp((s) => s.set)
  const found = selection ? findClip(project, selection) : null
  if (!found) return <ProjectDetails />
  const clip = found.clip
  const tabs = tabsFor(clip)
  const tab = tabs.some((t) => t.id === inspectorTab) ? inspectorTab : tabs[0].id
  return (
    <div className="pane-body inspector" key={clip.id}>
      <div className="ins-head">
        <span>{clip.type === 'text' ? clip.text : clip.label ?? clip.type}</span>
        <small>{selectedCount > 1 ? `${selectedCount} seleccionados · ` : ''}{sec(clipEnd(clip) - clip.start)}{clip.author && clip.author !== 'Tú' ? ` · ${clip.author}` : ''}{clip.disabled ? ' · desactivado' : ''}</small>
      </div>
      {tabs.length > 1 && (
        <div className="ins-tabs" role="tablist">
          {tabs.map((t) => <button key={t.id} role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => set({ inspectorTab: t.id })}>{t.label}</button>)}
        </div>
      )}
      {tab === 'video' && (clip.type === 'video' || clip.type === 'image') && <VisualBasics clip={clip} />}
      {tab === 'adjust' && (clip.type === 'video' || clip.type === 'image') && <Adjust clip={clip} />}
      {tab === 'audio' && (clip.type === 'video' || clip.type === 'audio') && <AudioTab clip={clip} />}
      {tab === 'speed' && (clip.type === 'video' || clip.type === 'audio') && <SpeedTab clip={clip} />}
      {tab === 'animation' && <AnimationTab clip={clip} />}
      {tab === 'text' && clip.type === 'text' && <TextTab clip={clip} />}
      {tab === 'captions' && clip.type === 'captions' && <CaptionTab clip={clip} />}
    </div>
  )
}
