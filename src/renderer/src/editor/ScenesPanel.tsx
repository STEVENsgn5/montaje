import { useState } from 'react'
import { Clapperboard, FolderOpen, MessageSquare, Play, RotateCw } from 'lucide-react'
import type { AnimScene } from '@shared/types'
import { player } from '../engine/player'
import { rpc, useApp } from '../store'
import { Empty } from '../ui/kit'
import { AnimFormatCover } from '../ui/StylePreview'

const STATUS: Record<AnimScene['status'], string> = { draft: 'Con cambios', rendering: 'Grabando…', ready: 'Lista', error: 'Con error' }

/** Escenas de un video animado: verlas, volver a grabarlas y pedirle cambios a Claude. */
export function ScenesPanel() {
  const project = useApp((s) => s.project)!
  const { animFormats, set, fail, notify } = useApp()
  const [busy, setBusy] = useState(false)
  const anim = project.animation!
  const format = animFormats.find((f) => f.id === anim.formatId)
  const main = project.tracks.find((t) => t.kind === 'video')
  const pending = anim.scenes.filter((s) => s.status !== 'ready')

  const render = async (ids?: string[]) => {
    setBusy(true)
    try {
      const results = await rpc<{ ok: boolean; message: string }[]>('anim.render', project.id, ids)
      const failed = results.filter((r) => !r.ok)
      notify(failed.length ? `${failed.length} ${failed.length === 1 ? 'escena falló' : 'escenas fallaron'}: pídele a Claude que las corrija` : 'Escenas grabadas')
    } catch (err) { fail(err) } finally { setBusy(false) }
  }
  const seek = (scene: AnimScene) => {
    const clip = main?.clips.find((c) => (c as { assetId?: string }).assetId === scene.assetId)
    if (clip) player.seek(clip.start + 0.01)
  }
  const ask = (scene: AnimScene, index: number) => set({ rightTab: 'claude', composerDraft: `En la escena ${index + 1} «${scene.title}» (${scene.id}): ` })

  return (
    <div className="pane-body scenes">
      {format && (
        <div className="scene-format">
          <AnimFormatCover format={format} compact />
          <div>
            <strong>{format.name}</strong>
            <small>{anim.scenes.length} {anim.scenes.length === 1 ? 'escena' : 'escenas'} · {anim.voice ? 'con voz de borrador' : 'sin voz'}</small>
          </div>
        </div>
      )}
      {anim.scenes.length === 0 ? (
        <Empty icon={<Clapperboard size={22} strokeWidth={1.5} />} title="Sin escenas todavía">
          <p>Pídele a Claude un video sobre un tema, o empieza con la plantilla del formato.</p>
          <button className="btn" disabled={busy} onClick={() => { setBusy(true); void rpc('anim.useTemplate', project.id, anim.formatId, anim.voice).catch(fail).finally(() => setBusy(false)) }}>Usar la plantilla</button>
        </Empty>
      ) : (
        <ol className="scene-list">
          {anim.scenes.map((s, i) => (
            <li key={s.id} className={`scene-row ${s.status}`}>
              <span className="scene-num">{i + 1}</span>
              <div className="grow">
                <div className="scene-head">
                  <strong>{s.title}</strong>
                  <span className={`scene-status ${s.status}`}>{STATUS[s.status]}</span>
                </div>
                {s.narration && <p className="scene-narration">{s.narration}</p>}
                {s.status === 'error' && s.error && <p className="scene-error">{s.error}</p>}
                <div className="scene-actions">
                  {s.duration ? <small>{s.duration.toFixed(1)} s</small> : <small>Sin grabar</small>}
                  <span className="grow" />
                  <button className="icon-btn ghost" disabled={!s.assetId} onClick={() => seek(s)} title="Ir a la escena" aria-label={`Ir a la escena ${i + 1}`}><Play size={13} /></button>
                  <button className="icon-btn ghost" disabled={busy || s.status === 'rendering'} onClick={() => void render([s.id])} title="Volver a grabar" aria-label={`Volver a grabar la escena ${i + 1}`}><RotateCw size={13} /></button>
                  <button className="icon-btn ghost" onClick={() => void rpc('anim.reveal', project.id, s.id)} title="Ver el HTML en Finder" aria-label={`Ver el HTML de la escena ${i + 1}`}><FolderOpen size={13} /></button>
                  <button className="btn small" onClick={() => ask(s, i)} title="Pedirle un cambio a Claude"><MessageSquare size={12} /> Cambiar</button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
      {pending.length > 0 && anim.scenes.length > 0 && (
        <button className="btn primary wide" disabled={busy} onClick={() => void render()}>{busy ? 'Grabando…' : `Grabar ${pending.length} ${pending.length === 1 ? 'escena' : 'escenas'}`}</button>
      )}
    </div>
  )
}
