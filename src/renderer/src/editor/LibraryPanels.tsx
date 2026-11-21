// Categorías de la biblioteca izquierda, organizadas como en CapCut: audio, texto, subtítulos, transiciones, filtros e inteligencia.
import { useEffect, useRef, useState } from 'react'
import { AudioLines, Eraser, ImagePlus, MessageSquareText, Music, Pause, Play, Plus, ScanFace, Scissors, Sparkles, UserRound, Volume2 } from 'lucide-react'
import { CAPTION_PRESETS, NEUTRAL_COLOR } from '@shared/presets'
import { clipEnd, findClip, fmtTime, mainTrack } from '@shared/timeline'
import type { CaptionClip, ColorGrade, TextStyle, TransitionType } from '@shared/types'
import { mediaUrl } from '../engine/compositor'
import { player } from '../engine/player'
import { rpc, useApp } from '../store'
import { Empty, Segmented } from '../ui/kit'
import { TranscriptPanel } from './TranscriptPanel'

function useSelectedClip() {
  const project = useApp((s) => s.project)!
  const selection = useApp((s) => s.selection)
  return selection ? findClip(project, selection)?.clip : undefined
}

// ---- Audio ----

export function AudioPanel() {
  const project = useApp((s) => s.project)!
  const { edit, runTool, notify, fail } = useApp()
  const [playing, setPlaying] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  const tracks = project.assets.filter((a) => a.kind === 'audio' && !a.sceneId)
  useEffect(() => () => audio.current?.pause(), [])

  const toggle = (id: string, path: string) => {
    audio.current?.pause()
    if (playing === id) { setPlaying(null); return }
    audio.current = new Audio(mediaUrl(path))
    audio.current.onended = () => setPlaying(null)
    void audio.current.play()
    setPlaying(id)
  }
  const music = project.tracks.find((t) => t.kind === 'audio' && !t.locked)
  const importAudio = async () => {
    try {
      const paths = await rpc<string[]>('media.pick')
      if (paths.length) await rpc('media.import', project.id, paths)
    } catch (err) { fail(err) }
  }
  return (
    <div className="pane-body">
      <div className="pane-actions"><button className="btn grow" onClick={() => void importAudio()}><Plus size={14} /> Importar audio</button></div>
      {!tracks.length && <Empty icon={<Music size={22} strokeWidth={1.5} />} title="Sin música ni efectos"><p>Importa archivos de audio. Para la música de fondo, RawCut baja el volumen cuando alguien habla.</p></Empty>}
      <div className="list-compact">
        {tracks.map((a) => (
          <div key={a.id} className="audio-row">
            <button className="icon-btn" onClick={() => toggle(a.id, a.path)} aria-label={playing === a.id ? 'Pausar' : 'Escuchar'} title={playing === a.id ? 'Pausar' : 'Escuchar'}>{playing === a.id ? <Pause size={14} /> : <Play size={14} />}</button>
            <div className="grow">
              <span>{a.name}</span>
              <small>{fmtTime(a.duration).slice(0, 5)}</small>
            </div>
            <button className="btn small" title="Música de fondo que baja con la voz" onClick={() => void runTool('add_music', { assetId: a.id, level: 0.15, duck: true }).then((r) => r && notify('Música añadida bajo la voz'))}><Volume2 size={12} /> Fondo</button>
            <button className="icon-btn" title="Añadir en el cabezal" aria-label={`Añadir ${a.name} en el cabezal`} onClick={() => void edit([{ op: 'add_clip', args: { assetId: a.id, start: player.time, ...(music ? { trackId: music.id } : {}) } }], `Añadir ${a.name}`)}><Plus size={14} /></button>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---- Texto ----

const TEXT_PRESETS: { name: string; text: string; style: Partial<TextStyle>; preview: React.CSSProperties }[] = [
  { name: 'Texto predeterminado', text: 'Texto', style: {}, preview: { fontWeight: 800 } },
  { name: 'Título grande', text: 'Título', style: { size: 0.075, weight: 900, y: 0.3, animationIn: 'pop' }, preview: { fontWeight: 900, fontSize: 22 } },
  { name: 'Rótulo inferior', text: 'Nombre Apellido', style: { size: 0.032, weight: 700, x: 0.06, y: 0.8, align: 'left', background: 'rgba(0,0,0,0.65)', animationIn: 'up', shadow: false }, preview: { fontWeight: 700, fontSize: 12, background: 'rgba(0,0,0,0.65)', padding: '2px 6px', borderRadius: 3 } },
  { name: 'Llamado a la acción', text: 'Escríbenos', style: { size: 0.05, weight: 900, y: 0.62, background: '#0052FF', color: '#FFFFFF', padding: 0.45, radius: 0.35, animationIn: 'pop', shadow: false }, preview: { fontWeight: 900, background: '#0052FF', color: '#FFFFFF', padding: '3px 9px', borderRadius: 8 } },
  { name: 'Cita', text: '"Una frase que importa"', style: { font: 'Georgia', size: 0.045, weight: 400, y: 0.45, animationIn: 'fade' }, preview: { fontFamily: 'Georgia', fontStyle: 'italic', fontSize: 13 } },
  { name: 'Máquina de escribir', text: 'Escribiendo…', style: { font: 'Menlo', size: 0.04, weight: 600, animationIn: 'typewriter' }, preview: { fontFamily: 'Menlo', fontSize: 12 } }
]

export function TextPanel() {
  const { edit } = useApp()
  return (
    <div className="pane-body">
      <small className="muted">Haz clic para añadirlo en el cabezal (⌘T añade el predeterminado).</small>
      <div className="preset-grid">
        {TEXT_PRESETS.map((p) => (
          <button key={p.name} className="preset-card" onClick={() => void edit([{ op: 'add_text', args: { text: p.text, start: player.time, duration: 3, style: p.style } }], `Añadir texto: ${p.name}`)}>
            <span className="preset-sample"><span style={p.preview}>{p.text.replace(/"/g, '')}</span></span>
            <span className="preset-name">{p.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---- Subtítulos ----

export function CaptionsPanel() {
  const project = useApp((s) => s.project)!
  const { styles, edit, runTool, notify } = useApp()
  const [mode, setMode] = useState<'auto' | 'text'>('auto')
  const existing = project.tracks.flatMap((t) => t.clips).find((c): c is CaptionClip => c.type === 'captions')
  const styleDefault = styles.find((s) => s.id === project.recipe.styleId)?.params.captions
  const [preset, setPreset] = useState(existing?.style.preset ?? styleDefault ?? 'impacto')
  const [busy, setBusy] = useState(false)
  const generate = async () => {
    setBusy(true)
    const res = await runTool('generate_captions', { preset })
    setBusy(false)
    if (res) notify('Subtítulos listos')
  }
  return (
    <div className="pane-body">
      <Segmented value={mode} onChange={setMode} options={[{ id: 'auto', label: 'Automáticos' }, { id: 'text', label: 'Editar por texto' }]} />
      {mode === 'text' ? <TranscriptPanel /> : (
        <>
          <small className="muted">Se transcribe en este Mac, sin costo. Elige un estilo:</small>
          <div className="preset-grid">
            {Object.values(CAPTION_PRESETS).map((c) => (
              <button key={c.preset} className={`preset-card ${preset === c.preset ? 'on' : ''}`} onClick={() => setPreset(c.preset)}>
                <span className="preset-sample">
                  <span style={{ fontFamily: c.font === 'system-ui' ? undefined : c.font, fontWeight: c.weight, textTransform: c.uppercase ? 'uppercase' : 'none', background: c.background, padding: c.background ? '2px 6px' : undefined, borderRadius: 4, textShadow: c.shadow ? '0 1px 4px rgba(0,0,0,.8)' : undefined, color: c.color, fontSize: 13 }}>
                    así <span style={{ color: c.highlight }}>se</span> ven
                  </span>
                </span>
                <span className="preset-name">{c.preset[0].toUpperCase() + c.preset.slice(1)}</span>
              </button>
            ))}
          </div>
          {existing ? (
            <div className="pane-actions">
              <button className="btn primary grow" onClick={() => void edit([{ op: 'set_caption_style', args: { preset } }], `Subtítulos: ${preset}`)}>Aplicar estilo</button>
              <button className="btn grow" disabled={busy} onClick={() => void generate()}>{busy ? 'Generando…' : 'Volver a generar'}</button>
            </div>
          ) : (
            <button className="btn primary wide" disabled={busy} onClick={() => void generate()}><MessageSquareText size={14} /> {busy ? 'Generando…' : 'Generar subtítulos'}</button>
          )}
        </>
      )}
    </div>
  )
}

// ---- Transiciones ----

const TRANSITIONS: { id: TransitionType | 'none'; name: string }[] = [
  { id: 'fade', name: 'Disolver' }, { id: 'slide_left', name: 'Deslizar' }, { id: 'slide_up', name: 'Subir' },
  { id: 'zoom', name: 'Zoom' }, { id: 'wipe', name: 'Cortinilla' }, { id: 'none', name: 'Sin transición' }
]

export function TransitionsPanel() {
  const project = useApp((s) => s.project)!
  const { edit, notify } = useApp()
  const selected = useSelectedClip()
  const apply = (type: TransitionType | 'none', name: string) => {
    // Va en el corte: el clip seleccionado, o el que empieza en el corte más cercano al cabezal.
    let target = selected && (selected.type === 'video' || selected.type === 'image') ? selected : undefined
    if (!target) {
      const clips = (mainTrack(project)?.clips ?? []).slice(1).filter((c) => c.type === 'video' || c.type === 'image')
      target = clips.sort((a, b) => Math.abs(a.start - player.time) - Math.abs(b.start - player.time))[0] as typeof selected & { type: 'video' | 'image' } | undefined
    }
    if (!target) return notify('Hace falta un corte: añade al menos dos clips en la pista principal')
    void edit([{ op: 'add_transition', args: { clipId: target.id, type, duration: 0.5 } }], `Transición: ${name}`)
    player.seek(Math.max(0, target.start - 0.4))
  }
  return (
    <div className="pane-body">
      <small className="muted">Se aplica al clip seleccionado o al corte más cercano al cabezal.</small>
      <div className="preset-grid">
        {TRANSITIONS.map((t) => (
          <button key={t.id} className="preset-card" onClick={() => apply(t.id, t.name)}>
            <span className={`preset-sample tr-demo ${t.id}`}><i className="a" /><i className="b" /></span>
            <span className="preset-name">{t.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---- Filtros ----

const FILTERS: { name: string; color: ColorGrade }[] = [
  { name: 'Natural', color: NEUTRAL_COLOR },
  { name: 'Cálido', color: { brightness: 1.03, contrast: 1.05, saturation: 1.08, temperature: 0.35, vignette: 0 } },
  { name: 'Frío', color: { brightness: 1, contrast: 1.05, saturation: 0.95, temperature: -0.35, vignette: 0 } },
  { name: 'Vívido', color: { brightness: 1.02, contrast: 1.12, saturation: 1.35, temperature: 0, vignette: 0 } },
  { name: 'Mate', color: { brightness: 1.06, contrast: 0.85, saturation: 0.85, temperature: 0.05, vignette: 0 } },
  { name: 'Blanco y negro', color: { brightness: 1, contrast: 1.15, saturation: 0, temperature: 0, vignette: 0.2 } },
  { name: 'Cine', color: { brightness: 0.97, contrast: 1.12, saturation: 0.88, temperature: 0.1, vignette: 0.35 } }
]

export function FiltersPanel() {
  const project = useApp((s) => s.project)!
  const { edit, notify, projects } = useApp()
  const selected = useSelectedClip()
  const dir = projects.find((p) => p.id === project.id)?.dir
  const cover = project.assets.find((a) => a.kind === 'video' && a.analysis.status === 'ready')
  const sample = cover && dir ? mediaUrl(`${dir}/thumbs/${cover.id}-cover.jpg`) : project.assets.find((a) => a.kind === 'image') ? mediaUrl(project.assets.find((a) => a.kind === 'image')!.path) : null
  const visual = selected && (selected.type === 'video' || selected.type === 'image') ? selected : undefined
  const apply = (name: string, color: ColorGrade) => {
    const ids = visual ? [visual.id] : project.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' || c.type === 'image').map((c) => c.id)
    if (!ids.length) return notify('Añade un video o una imagen primero')
    void edit(ids.map((clipId) => ({ op: 'set_color', args: { clipId, ...color } })), `Filtro ${name}`)
    if (!visual) notify(`Filtro ${name} aplicado a todos los clips`)
  }
  return (
    <div className="pane-body">
      <small className="muted">{visual ? 'Se aplica al clip seleccionado.' : 'Sin clip seleccionado, se aplica a todo el video.'}</small>
      <div className="preset-grid">
        {FILTERS.map((f) => (
          <button key={f.name} className="preset-card" onClick={() => apply(f.name, f.color)}>
            <span className="preset-sample filter" style={{ filter: `brightness(${f.color.brightness}) contrast(${f.color.contrast}) saturate(${f.color.saturation})` }}>
              {sample ? <img src={sample} alt="" /> : <i className="filter-fallback" />}
              {f.color.temperature !== 0 && <i className="tint" style={{ background: f.color.temperature > 0 ? '#ff9a3c' : '#3c8cff', opacity: Math.abs(f.color.temperature) * 0.4 }} />}
              {f.color.vignette > 0 && <i className="vignette" style={{ opacity: f.color.vignette * 1.6 }} />}
            </span>
            <span className="preset-name">{f.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---- Inteligente ----

export function SmartPanel() {
  const project = useApp((s) => s.project)!
  const { runTool, notify, set, fail } = useApp()
  const selected = useSelectedClip()
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, fn: () => Promise<string | null | void>) => {
    setBusy(key)
    try {
      const res = await fn()
      if (res) notify(res.split('\n')[0])
    } catch (err) { fail(err) } finally { setBusy(null) }
  }
  const video = selected?.type === 'video' ? selected : undefined
  const hasVideo = project.tracks.some((t) => t.clips.some((c) => c.type === 'video'))
  const cards = [
    { key: 'silences', icon: Scissors, title: 'Quitar silencios', detail: 'Corta las pausas largas en todo el video.', disabled: !hasVideo, run: () => runTool('remove_silences', { minSilence: 0.4, padding: 0.08 }) },
    { key: 'fillers', icon: Eraser, title: 'Quitar muletillas', detail: '"Eh", "este", "o sea"... solo cuando están aisladas.', disabled: !hasVideo, run: () => runTool('remove_filler_words', {}) },
    { key: 'reframe', icon: ScanFace, title: 'Encuadre automático', detail: 'Sigue la cara para el formato del proyecto.', disabled: !hasVideo, run: () => runTool('smart_reframe', video ? { clipIds: [video.id] } : {}) },
    { key: 'cutout', icon: UserRound, title: 'Quitar fondo', detail: video ? 'Deja solo a la persona del clip seleccionado.' : 'Selecciona un clip de video.', disabled: !video, run: async () => { await rpc('media.matte', project.id, video!.id, 'person', 'cutout'); return 'Fondo quitado' } },
    { key: 'loudness', icon: AudioLines, title: 'Nivelar audio', detail: 'Lleva la voz a -14 LUFS, el nivel de las redes.', disabled: !hasVideo, run: () => runTool('normalize_audio', {}) }
  ]
  return (
    <div className="pane-body">
      <small className="muted">Corren en este Mac, sin gastar tokens. Puedes deshacer cada una con ⌘Z.</small>
      <div className="smart-list">
        {cards.map((c) => (
          <button key={c.key} className="smart-card" disabled={c.disabled || !!busy} onClick={() => void run(c.key, c.run)}>
            <c.icon size={18} strokeWidth={1.6} />
            <span className="grow"><strong>{busy === c.key ? 'Trabajando…' : c.title}</strong><small>{c.detail}</small></span>
          </button>
        ))}
        <button className="smart-card" onClick={() => set({ sheet: { kind: 'image' } })}>
          <ImagePlus size={18} strokeWidth={1.6} />
          <span className="grow"><strong>Generar imagen</strong><small>Con Gemini. Necesita tu clave en Ajustes.</small></span>
        </button>
        <button className="smart-card accent" onClick={() => set({ rightTab: 'claude' })}>
          <Sparkles size={18} strokeWidth={1.6} />
          <span className="grow"><strong>Pedirle a Claude</strong><small>Para una edición completa con plan, estilo y revisión.</small></span>
        </button>
      </div>
      {selected && <small className="muted">Seleccionado: {selected.label ?? selected.type}, {(clipEnd(selected) - selected.start).toFixed(1)} s</small>}
    </div>
  )
}
