import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, Check, Palette, RotateCcw, Sparkles, Square, Trash2, Wand2 } from 'lucide-react'
import { AGENT_ROLES, learnStylePrompt } from '@shared/presets'
import type { AgentState, Run, RunEntry } from '@shared/types'
import { rpc, useApp } from '../store'
import { Picker } from '../ui/kit'
import { AutoVideo, primaryExample } from '../ui/StylePreview'

const roleOf = (role: string) => AGENT_ROLES[role] ?? { name: role, summary: '', color: '#8e8e93' }

function AgentCard({ agent }: { agent: AgentState }) {
  const role = roleOf(agent.role)
  return (
    <div className={`agent-card ${agent.status}`} style={{ '--agent': role.color } as React.CSSProperties}>
      <span className="agent-orb">{agent.status === 'done' ? <Check size={10} strokeWidth={3} /> : role.name[0]}</span>
      <div className="grow">
        <strong>{role.name}</strong>
        <small>{agent.activity}</small>
      </div>
      {agent.tools > 0 && <em>{agent.tools}</em>}
    </div>
  )
}

function PlanCard({ entry, projectId }: { entry: Extract<RunEntry, { kind: 'plan' }>; projectId: string }) {
  const { fail } = useApp()
  const [changing, setChanging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const answer = async (decision: 'approved' | 'changes' | 'rejected') => {
    try { await rpc('agents.answerPlan', projectId, entry.id, decision, feedback) } catch (err) { fail(err) }
  }
  return (
    <div className={`plan-card ${entry.state}`}>
      <div className="plan-title"><Sparkles size={13} /> {entry.title}</div>
      <p>{entry.summary}</p>
      <ol>{entry.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      {entry.state === 'pending' ? (
        changing ? (
          <div className="plan-feedback">
            <textarea autoFocus rows={2} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="¿Qué cambiarías?" aria-label="Cambios al plan" />
            <div className="plan-actions">
              <button className="btn small" onClick={() => setChanging(false)}>Volver</button>
              <button className="btn small primary" disabled={!feedback.trim()} onClick={() => void answer('changes')}>Enviar</button>
            </div>
          </div>
        ) : (
          <div className="plan-actions">
            <button className="btn small ghost" onClick={() => void answer('rejected')}>Cancelar</button>
            <button className="btn small" onClick={() => setChanging(true)}>Ajustar</button>
            <button className="btn small primary" onClick={() => void answer('approved')}><Check size={12} /> Aprobar</button>
          </div>
        )
      ) : (
        <div className="plan-state">{entry.state === 'approved' ? 'Aprobado' : entry.state === 'changes' ? `Cambios pedidos: ${entry.feedback}` : 'Cancelado'}</div>
      )}
    </div>
  )
}

/** Con el plan de Claude no hay cobro aparte: el monto es lo que costaría pagando por uso. */
function costLabel(run: Run): string {
  if (run.costUsd === undefined) return ''
  if (run.billing === 'plan') return ` · incluido en tu plan (≈ US$${run.costUsd.toFixed(2)})`
  return ` · US$${run.costUsd.toFixed(3)}`
}

function costTitle(run: Run): string | undefined {
  if (run.costUsd === undefined) return undefined
  if (run.billing === 'plan') return `Esta corrida usó parte del límite de tu plan${run.planName ? ` ${run.planName}` : ''}; no se cobra aparte. El monto es lo que costaría con precios de pago por uso.`
  if (run.billing === 'api') return 'Cobrado por uso a tu clave de Anthropic.'
  return undefined
}

function RunSummary({ run }: { run: Run }) {
  const { fail, notify } = useApp()
  const seconds = Math.round(((run.endedAt ?? Date.now()) - run.startedAt) / 1000)
  const revert = async () => {
    try {
      await rpc('agents.revert', run.projectId, run.id)
      notify('Se revirtió todo lo que hizo esta corrida')
    } catch (err) { fail(err) }
  }
  return (
    <div className={`run-summary ${run.status}`}>
      <div>
        <strong>{run.status === 'done' ? 'Edición terminada' : run.status === 'stopped' ? 'Detenida' : 'Con errores'}</strong>
        <small title={costTitle(run)}>{run.edits} cambios · {seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`}{costLabel(run)}</small>
      </div>
      {run.edits > 0 && !run.reverted && <button className="btn small ghost" onClick={() => void revert()}><RotateCcw size={12} /> Revertir</button>}
      {run.reverted && <small>Revertida</small>}
    </div>
  )
}

const QUICK = [
  { label: 'Editar con el estilo elegido', prompt: 'Edita este material siguiendo el estilo elegido y entrégame el primer corte.' },
  { label: 'Limpiar silencios y muletillas', prompt: 'Quita los silencios y las muletillas sin cambiar el orden. No hagas nada más.' },
  { label: 'Añadir subtítulos', prompt: 'Añade subtítulos con el preset del estilo y corrige los errores que veas.' },
  { label: 'Adaptar al formato', prompt: 'Adapta el video al formato actual siguiendo a la persona con el encuadre inteligente.' },
  { label: 'Aprender un estilo de este video', prompt: learnStylePrompt() },
  { label: 'Guardar esta forma de editar como estilo', prompt: 'Revisa cómo está editado este proyecto y guárdalo como un estilo nuevo con save_style, con instrucciones concretas y parámetros que lo reproduzcan. No cambies el timeline.' }
]

export function AgentPanel() {
  const project = useApp((s) => s.project)!
  const conversation = useApp((s) => s.conversation)
  const { styles, brands, settings, edit, fail } = useApp()
  const [prompt, setPrompt] = useState('')
  const [planFirst, setPlanFirst] = useState(settings?.planFirst ?? true)
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const composerDraft = useApp((s) => s.composerDraft)
  useEffect(() => {
    if (composerDraft === null) return
    setPrompt(composerDraft)
    useApp.getState().set({ composerDraft: null })
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.setSelectionRange(composerDraft.length, composerDraft.length) })
  }, [composerDraft])
  const entries = conversation?.entries ?? []
  const runs = conversation?.runs ?? []
  const active = runs.find((r) => r.status === 'running' || r.status === 'waiting')
  const lastRun = runs[runs.length - 1]

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [entries.length, active?.agents.length])

  const send = async (text: string) => {
    const clean = text.trim()
    if (!clean) return
    try {
      await rpc('agents.start', { projectId: project.id, prompt: clean, planFirst })
      setPrompt('')
    } catch (err) { fail(err) }
  }

  const styleOptions = useMemo(() => styles.map((s) => {
    const example = primaryExample(s)
    return { id: s.id, label: s.name, detail: s.description, color: s.accent, preview: example ? <AutoVideo example={example} /> : undefined }
  }), [styles])
  const brandOptions = useMemo(() => brands.map((b) => ({ id: b.id, label: b.name, detail: b.description })), [brands])
  const empty = entries.length === 0

  return (
    <div className="agent-panel">
      <div className="thread" ref={threadRef}>
        {empty && (
          <div className="thread-empty">
            <div className="orb-hero"><Wand2 size={20} /></div>
            <h3>¿Cómo editamos este video?</h3>
            <p>Claude analiza el material, te propone un plan y coordina al equipo. Todo queda en el timeline, y lo puedes cambiar o revertir.</p>
            <div className="quick-list">
              {QUICK.map((q) => <button key={q.label} disabled={!project.assets.length} onClick={() => void send(q.prompt)}>{q.label}</button>)}
            </div>
          </div>
        )}
        {entries.map((e) => {
          if (e.kind === 'user') return <div key={e.id} className="bubble user">{e.text}</div>
          if (e.kind === 'text') {
            const role = roleOf(e.agent)
            return (
              <div key={e.id} className="bubble agent">
                <span className="bubble-role" style={{ color: role.color }}>{role.name}</span>
                {e.text}
              </div>
            )
          }
          if (e.kind === 'plan') return <PlanCard key={e.id} entry={e} projectId={project.id} />
          if (e.kind === 'media') return <figure key={e.id} className="review-sheet"><img src={e.dataUrl} alt={e.caption} /><figcaption>{e.agent}: {e.caption}</figcaption></figure>
          return <div key={e.id} className="bubble error">{e.text}</div>
        })}
        {active && (
          <div className="agent-list">
            {active.agents.map((a) => <AgentCard key={a.key} agent={a} />)}
          </div>
        )}
        {!active && lastRun && <RunSummary run={lastRun} />}
      </div>

      <div className="composer">
        <div className="recipe-chips">
          <Picker label="Estilo" up icon={<Sparkles size={12} />} placeholder="Sin estilo" value={project.recipe.styleId} options={styleOptions} onChange={(id) => void edit([{ op: 'set_recipe', args: { styleId: id } }], 'Cambiar estilo')} />
          <Picker label="Marca" up icon={<Palette size={12} />} placeholder="Sin marca" value={project.recipe.brandId} options={brandOptions} onChange={(id) => void edit([{ op: 'set_recipe', args: { brandId: id } }], 'Cambiar marca')} />
          <span className="grow" />
          <button className={`chip plain ${planFirst ? 'active' : ''}`} onClick={() => setPlanFirst(!planFirst)} title={planFirst ? 'Claude propone un plan y espera tu aprobación' : 'Claude edita directo, sin pedir aprobación'}>{planFirst ? 'Con plan' : 'Directo'}</button>
          {!empty && !active && <button className="icon-btn ghost" title="Empezar una conversación nueva" aria-label="Empezar una conversación nueva" onClick={() => void rpc('agents.reset', project.id)}><Trash2 size={13} /></button>}
        </div>
        <div className="composer-box">
          <textarea ref={inputRef} rows={2} value={prompt} placeholder={active ? 'Los agentes están trabajando…' : 'Pídele algo a Claude…'} disabled={!!active} aria-label="Pedido para Claude"
            onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(prompt) } }} />
          {active
            ? <button className="send stop" onClick={() => void rpc('agents.stop', project.id)} aria-label="Detener"><Square size={12} fill="currentColor" /></button>
            : <button className="send" disabled={!prompt.trim()} onClick={() => void send(prompt)} aria-label="Enviar"><ArrowUp size={15} strokeWidth={2.5} /></button>}
        </div>
      </div>
    </div>
  )
}
