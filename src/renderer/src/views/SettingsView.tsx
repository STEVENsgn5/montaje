import { useState } from 'react'
import { Check } from 'lucide-react'
import type { Settings } from '@shared/types'
import { rpc, useApp } from '../store'
import { Field, Slider, Toggle } from '../ui/kit'

const MODELS = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', detail: 'US$4 / US$20 por millón' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', detail: 'US$2 / US$10 por millón' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', detail: 'US$0.10 / US$0.50 por millón' }
]

function SecretField({ label, name, isSet, hint, placeholder }: { label: string; name: 'anthropicKey' | 'geminiKey'; isSet?: boolean; hint: string; placeholder: string }) {
  const { set, notify, fail } = useApp()
  const [value, setValue] = useState('')
  const save = async (next: string | null) => {
    try {
      set({ settings: await rpc<Settings>('settings.setSecret', name, next) })
      setValue('')
      notify(next ? 'Clave guardada en el llavero de macOS' : 'Clave eliminada')
    } catch (err) { fail(err) }
  }
  return (
    <Field label={label} hint={hint}>
      <div className="input-row">
        <input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} placeholder={isSet ? '•••••••• (guardada)' : placeholder} />
        {value ? <button type="button" className="btn primary small" onClick={() => void save(value.trim())}>Guardar</button> : isSet ? <button type="button" className="btn small" onClick={() => void save(null)}>Quitar</button> : null}
      </div>
    </Field>
  )
}

export function SettingsView() {
  const { settings, set, notify, fail } = useApp()
  if (!settings) return null
  const update = async (patch: Partial<Settings>) => {
    try { set({ settings: await rpc<Settings>('settings.update', patch) }) } catch (err) { fail(err) }
  }
  const command = `claude mcp add --transport http rawcut http://127.0.0.1:${settings.mcpPort}/mcp`
  return (
    <div className="page narrow">
      <header className="page-head">
        <div className="drag-spacer" />
        <div><h1>Ajustes</h1></div>
      </header>

      <section className="settings-group">
        <h2>Claude</h2>
        <SecretField label="Clave de Anthropic (opcional)" name="anthropicKey" isSet={settings.anthropicKeySet} placeholder="sk-ant-…" hint="Sin clave, RawCut usa tu plan de Claude con la sesión de Claude Code de este Mac y no cobra nada aparte. Con clave, cada corrida se cobra por uso a esa cuenta." />
        <div className="row-3">
          {([['directorModel', 'Director'], ['workerModel', 'Editores'], ['fastModel', 'Tareas simples']] as const).map(([key, label]) => (
            <Field key={key} label={label}>
              <select value={settings[key]} onChange={(e) => void update({ [key]: e.target.value })}>
                {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </Field>
          ))}
        </div>
        <Slider label={settings.anthropicKeySet ? 'Tope de gasto por corrida' : 'Tope por corrida'} hint={settings.anthropicKeySet ? 'Se cobra por uso a tu clave de Anthropic. La corrida se detiene al llegar a este monto.' : 'Con tu plan no se cobra: el monto es lo que costaría pagando por uso. Sirve para que una sola corrida no gaste mucho del límite del plan.'} value={settings.maxBudgetUsd} min={0.5} max={20} step={0.5} format={(v) => `US$${v.toFixed(2)}`} onInput={(v) => set({ settings: { ...settings, maxBudgetUsd: v } })} onCommit={(v) => void update({ maxBudgetUsd: v })} />
        <Toggle checked={settings.planFirst} onChange={(v) => void update({ planFirst: v })} label="Proponer un plan antes de editar" detail="Claude espera tu aprobación antes de tocar el timeline." />
      </section>

      <section className="settings-group">
        <h2>Generación de imágenes</h2>
        <SecretField label="Clave de Gemini" name="geminiKey" isSet={settings.geminiKeySet} placeholder="AIza…" hint="Se guarda cifrada. Sin ella, Claude edita igual pero no genera imágenes." />
        <Field label="Modelo de imagen"><input value={settings.imageModel} onChange={(e) => set({ settings: { ...settings, imageModel: e.target.value } })} onBlur={(e) => void update({ imageModel: e.target.value })} /></Field>
      </section>

      <section className="settings-group">
        <h2>Transcripción</h2>
        <Field label="Idioma" hint="La transcripción corre en este Mac con el modelo de voz de Apple.">
          <select value={settings.locale} onChange={(e) => void update({ locale: e.target.value })}>
            <option value="es-CO">Español (Colombia)</option>
            <option value="es-MX">Español (México)</option>
            <option value="es-ES">Español (España)</option>
            <option value="en-US">Inglés (Estados Unidos)</option>
            <option value="pt-BR">Portugués (Brasil)</option>
          </select>
        </Field>
      </section>

      <section className="settings-group">
        <h2>Conexión con Claude Code</h2>
        <Toggle checked={settings.mcpEnabled} onChange={(v) => void update({ mcpEnabled: v })} label="Servidor MCP local" detail="Permite que Claude Code o Claude Desktop editen el proyecto abierto. Solo acepta conexiones de este Mac." />
        {settings.mcpEnabled && (
          <div className="code-copy">
            <code>{command}</code>
            <button className="btn small" onClick={() => { void navigator.clipboard.writeText(command); notify('Comando copiado') }}><Check size={12} /> Copiar</button>
          </div>
        )}
      </section>
    </div>
  )
}
