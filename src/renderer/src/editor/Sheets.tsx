import { useState } from 'react'
import { Download, Sparkles } from 'lucide-react'
import { EXPORT_PRESETS } from '@shared/presets'
import { projectDuration } from '@shared/timeline'
import { rpc, useApp } from '../store'
import { SHORTCUT_GROUPS } from './shortcuts'
import { Field, Sheet } from '../ui/kit'

export function ExportSheet({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project)!
  const { fail, notify } = useApp()
  const [preset, setPreset] = useState('social')
  const duration = projectDuration(project)
  const start = async () => {
    try {
      const path = await rpc<string | null>('export.start', project.id, preset)
      if (path) {
        notify('Exportando en segundo plano. Puedes seguir trabajando.')
        onClose()
      }
    } catch (err) { fail(err) }
  }
  return (
    <Sheet title="Exportar video" subtitle={`${project.format.width}×${project.format.height} · ${duration.toFixed(1)} s`} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={duration <= 0} onClick={() => void start()}><Download size={14} /> Exportar</button>
      </>}>
      <div className="option-list">
        {EXPORT_PRESETS.map((p) => (
          <button key={p.id} className={`option ${preset === p.id ? 'on' : ''}`} onClick={() => setPreset(p.id)}>
            <strong>{p.name}</strong>
            <small>{p.detail}</small>
            <em>≈ {Math.max(1, Math.round((p.bitrate / 8 / 1_000_000) * duration))} MB</em>
          </button>
        ))}
      </div>
    </Sheet>
  )
}

export function ImageSheet({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project)!
  const { fail, notify, settings, set } = useApp()
  const ratio = project.format.width / project.format.height
  const [aspect, setAspect] = useState(ratio < 0.7 ? '9:16' : ratio < 0.9 ? '4:5' : ratio < 1.2 ? '1:1' : '16:9')
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const generate = async () => {
    setBusy(true)
    try {
      await rpc('media.generateImage', project.id, prompt, aspect)
      notify('Imagen lista en Medios')
      onClose()
    } catch (err) {
      fail(err)
      setBusy(false)
    }
  }
  return (
    <Sheet title="Generar imagen" subtitle="Se agrega a tus medios para usarla en el timeline." onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancelar</button>
        {settings?.geminiKeySet
          ? <button className="btn primary" disabled={busy || !prompt.trim()} onClick={() => void generate()}><Sparkles size={14} /> {busy ? 'Generando…' : 'Generar'}</button>
          : <button className="btn primary" onClick={() => { onClose(); void useApp.getState().closeProject(); set({ section: 'settings' }) }}>Agregar clave de Gemini</button>}
      </>}>
      <Field label="Descripción"><textarea rows={4} autoFocus value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Fotografía de un escritorio con café al amanecer, luz cálida, sin texto" /></Field>
      <div className="pill-row">
        {['9:16', '4:5', '1:1', '16:9'].map((a) => <button key={a} className={`pill ${aspect === a ? 'on' : ''}`} onClick={() => setAspect(a)}>{a}</button>)}
      </div>
    </Sheet>
  )
}

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Atajos de teclado" subtitle="Siguen la distribución de CapCut para escritorio. ⌘/ abre esta lista." onClose={onClose} wide>
      <div className="shortcut-grid">
        {SHORTCUT_GROUPS.map((g) => (
          <section key={g.title}>
            <h4>{g.title}</h4>
            {g.items.map((it) => (
              <div key={it.keys} className="shortcut-row">
                <span>{it.label}</span>
                <kbd>{it.keys}</kbd>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Sheet>
  )
}
