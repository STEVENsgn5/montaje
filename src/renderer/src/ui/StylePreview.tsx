import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { CAPTION_PRESETS } from '@shared/presets'
import type { AnimFormat, Style, StyleExample } from '@shared/types'
import { mediaUrl } from '../engine/compositor'
import { rpc, useApp } from '../store'

/** Las referencias del usuario van primero: muestran mejor lo que busca que un demo. */
export const primaryExample = (s: Style): StyleExample | undefined => s.examples?.find((e) => e.kind === 'reference') ?? s.examples?.[0]

const exampleLabel = (e: StyleExample) => (e.kind === 'reference' ? 'Referencia' : 'Demo')

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`

/** Portada de un estilo. Su video de ejemplo corre, sin sonido, mientras el cursor está encima. */
export function StyleCover({ style, compact, children }: { style: Style; compact?: boolean; children?: ReactNode }) {
  const video = useRef<HTMLVideoElement>(null)
  const example = primaryExample(style)
  const preset = style.params.captions ? CAPTION_PRESETS[style.params.captions] : undefined
  const play = () => { void video.current?.play().catch(() => undefined) }
  // load() devuelve el póster; sin esto quedaría congelado el último cuadro visto.
  const stop = () => { video.current?.pause(); video.current?.load() }
  const wide = example ? example.width >= example.height : false
  return (
    <div className={`style-cover ${compact ? 'compact' : ''} ${example ? 'has-video' : ''}`} style={{ '--accent': style.accent } as React.CSSProperties} onMouseEnter={play} onMouseLeave={stop}>
      {example ? (
        <>
          <span className={`example-badge ${example.kind}`}>{exampleLabel(example)}</span>
          <div className="style-frame" style={{ aspectRatio: `${example.width} / ${example.height}`, ...(wide ? { width: 'calc(100% - 20px)' } : { height: 'calc(100% - 20px)' }) }}>
            <video ref={video} src={mediaUrl(example.path!)} poster={example.posterPath ? mediaUrl(example.posterPath) : undefined} muted loop playsInline preload="none" />
          </div>
        </>
      ) : (
        <div className="style-phone">
          <i className="bar" /><i className="bar short" />
          <span style={{ fontFamily: preset?.font === 'Georgia' ? 'Georgia' : undefined, textTransform: preset?.uppercase ? 'uppercase' : 'none', fontWeight: preset?.weight ?? 700 }}>
            Tu <em style={{ color: preset?.highlight && preset.highlight !== '#FFFFFF' ? preset.highlight : style.accent }}>estilo</em>
          </span>
        </div>
      )}
      {children}
    </div>
  )
}

export function AutoVideo({ example }: { example: StyleExample }) {
  return <video src={mediaUrl(example.path!)} poster={example.posterPath ? mediaUrl(example.posterPath) : undefined} autoPlay muted loop playsInline />
}

/** Videos de ejemplo dentro de la hoja de un estilo: reproducir con sonido, añadir y quitar. */
export function ExamplesSection({ style, onChange }: { style: Style; onChange: (examples: StyleExample[]) => void }) {
  const { loadLibrary, fail } = useApp()
  const [currentId, setCurrentId] = useState<string | undefined>(primaryExample(style)?.id)
  const [busy, setBusy] = useState(false)
  const list = style.examples ?? []
  const current = list.find((e) => e.id === currentId) ?? list[0]

  useEffect(() => { if (!currentId && list[0]) setCurrentId(list[0].id) }, [currentId, list])

  const add = async () => {
    setBusy(true)
    try {
      const paths = await rpc<string[]>('media.pick')
      let latest = style
      for (const path of paths) latest = await rpc<Style>('library.addStyleExample', style.id, path, 'reference')
      if (paths.length) {
        onChange(latest.examples ?? [])
        setCurrentId(latest.examples?.at(-1)?.id)
        await loadLibrary()
      }
    } catch (err) { fail(err) } finally { setBusy(false) }
  }
  const remove = async (id: string) => {
    try {
      const next = await rpc<Style>('library.removeStyleExample', style.id, id)
      onChange(next.examples ?? [])
      if (currentId === id) setCurrentId(undefined)
      await loadLibrary()
    } catch (err) { fail(err) }
  }

  if (!style.id) return <div className="examples empty-state"><span>Guarda el estilo para poder añadirle videos de ejemplo.</span></div>

  const addButton = <button type="button" className="btn small" disabled={busy} onClick={() => void add()}><Plus size={12} /> {busy ? 'Preparando video…' : 'Añadir video de referencia'}</button>

  if (!current) {
    return <div className="examples empty-state"><span>Este estilo aún no tiene videos. Añade uno que muestre el resultado que buscas: Claude lo mira antes de editar.</span>{addButton}</div>
  }

  return (
    <div className="examples">
      <div className="example-stage">
        <video key={current.id} src={mediaUrl(current.path!)} poster={current.posterPath ? mediaUrl(current.posterPath) : undefined} controls playsInline preload="metadata" />
      </div>
      <div className="example-side">
        <h4>{current.title}</h4>
        <p>
          {current.kind === 'demo'
            ? `Demo generado por RawCut con este estilo, para mostrar su ritmo y sus subtítulos. ${current.source ?? ''} El estilo no salió de este video.`
            : `Video de referencia: ${current.source ?? current.title}. Claude lo mira antes de editar con este estilo.`}
        </p>
        <div className="example-list">
          {list.map((e) => (
            <div key={e.id} className={`example-row ${e.id === current.id ? 'on' : ''}`}>
              <button type="button" className="example-pick" onClick={() => setCurrentId(e.id)}>
                {e.posterPath && <img src={mediaUrl(e.posterPath)} alt="" />}
                <span><span>{e.title}</span><small>{exampleLabel(e)} · {clock(e.duration)}</small></span>
              </button>
              <button type="button" className="icon-btn ghost" aria-label={`Quitar ${e.title}`} title="Quitar" onClick={() => void remove(e.id)}><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
        {addButton}
      </div>
    </div>
  )
}

/** Portada de un formato animado: su video de ejemplo corre al pasar el cursor. */
export function AnimFormatCover({ format, compact, children }: { format: AnimFormat; compact?: boolean; children?: ReactNode }) {
  const video = useRef<HTMLVideoElement>(null)
  const ex = format.example
  const wide = ex ? ex.width >= ex.height : false
  return (
    <div className={`style-cover anim-cover ${compact ? 'compact' : ''} ${ex ? 'has-video' : ''}`} style={{ '--accent': format.accent } as React.CSSProperties}
      onMouseEnter={() => { void video.current?.play().catch(() => undefined) }} onMouseLeave={() => { video.current?.pause(); video.current?.load() }}>
      <span className="example-badge">{format.category}</span>
      {ex ? (
        <div className="style-frame" style={{ aspectRatio: `${ex.width} / ${ex.height}`, ...(wide ? { width: 'calc(100% - 20px)' } : { height: 'calc(100% - 20px)' }) }}>
          <video ref={video} src={mediaUrl(ex.path)} poster={ex.posterPath ? mediaUrl(ex.posterPath) : undefined} muted loop playsInline preload="none" />
        </div>
      ) : <div className="style-phone"><span>{format.name}</span></div>}
      {children}
    </div>
  )
}
