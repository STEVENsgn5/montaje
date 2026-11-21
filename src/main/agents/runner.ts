// Corre el equipo con el Agent SDK y traduce sus mensajes a estado para el panel.
import { createSdkMcpServer, query, tool, type HookCallback, type Query } from '@anthropic-ai/claude-agent-sdk'
import { app, Notification } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { AGENT_ROLES } from '@shared/presets'
import type { AgentState, Conversation, Run, RunEntry } from '@shared/types'
import { broadcast } from '../bus'
import { getBrand, getStyle } from '../library'
import { claudeExecutable, projectDir, projectPath, shortId } from '../paths'
import { getSecret, getSettings } from '../settings'
import { checkpoint, getProject, restore } from '../store'
import { teamAgents } from './prompts'
import { describeActivity, runTool, TOOLS, type ToolContext } from './tools'

const SERVER = 'rawcut'
const PREFIX = `mcp__${SERVER}__`

const conversations = new Map<string, Conversation>()
const active = new Map<string, { run: Run; q?: Query; abort: AbortController; pendingPlan?: { entryId: string; resolve: (answer: string) => void } }>()
const listeners = new Set<() => void>()
export const onRunsChanged = (fn: () => void) => { listeners.add(fn) }

export function getConversation(projectId: string): Conversation {
  let c = conversations.get(projectId)
  if (c) return c
  const file = `${projectDir(projectId)}/conversation.json`
  c = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Conversation : { projectId, entries: [], runs: [] }
  // Una corrida que quedó abierta al cerrar la app ya no sigue viva.
  for (const r of c.runs) if (r.status === 'running' || r.status === 'waiting') r.status = 'stopped'
  conversations.set(projectId, c)
  return c
}

function persist(c: Conversation) {
  // Las imágenes de revisión no se guardan: pesan y se pueden volver a renderizar.
  const slim = { ...c, entries: c.entries.filter((e) => e.kind !== 'media').slice(-300), runs: c.runs.slice(-30) }
  writeFileSync(projectPath(c.projectId, 'conversation.json'), JSON.stringify(slim))
}

function publish(c: Conversation) {
  broadcast('agents:update', c)
  listeners.forEach((fn) => fn())
}

export const activeRuns = (): Run[] => [...active.values()].map((a) => a.run)

function pushEntry(c: Conversation, entry: RunEntry) {
  c.entries.push(entry)
  publish(c)
}

function notify(title: string, body: string) {
  if (Notification.isSupported()) new Notification({ title, body, silent: false }).show()
}

export interface StartOptions { projectId: string; prompt: string; planFirst?: boolean; fresh?: boolean }

export function startRun(opts: StartOptions): Run {
  const { projectId, prompt } = opts
  if (active.has(projectId)) throw new Error('Ya hay agentes trabajando en este proyecto')
  const c = getConversation(projectId)
  const settings = getSettings()
  const project = getProject(projectId)
  const style = getStyle(project.recipe.styleId)
  const brand = getBrand(project.recipe.brandId)
  const planFirst = opts.planFirst ?? settings.planFirst

  const cp = checkpoint(projectId, `Antes de: ${prompt.slice(0, 48)}`, 'Sistema')
  const director: AgentState = { key: 'director', role: 'director', status: 'working', activity: 'Leyendo tu pedido', tools: 0, startedAt: Date.now() }
  const run: Run = { id: shortId(), projectId, status: 'running', prompt, startedAt: Date.now(), agents: [director], edits: 0, checkpointId: cp.id }
  const abort = new AbortController()
  const state: { run: Run; q?: Query; abort: AbortController; pendingPlan?: { entryId: string; resolve: (answer: string) => void } } = { run, abort }
  active.set(projectId, state)
  c.runs.push(run)
  pushEntry(c, { kind: 'user', id: shortId(), text: prompt, at: Date.now() })

  // Atribución: cada llamada se anota antes de ejecutarse con el agente que la hizo.
  const authorQueue = new Map<string, string[]>()
  const preToolUse: HookCallback = async (input) => {
    const i = input as { tool_name?: string; agent_type?: string }
    if (i.tool_name?.startsWith(PREFIX)) {
      const queue = authorQueue.get(i.tool_name) ?? []
      queue.push(i.agent_type ?? 'director')
      authorQueue.set(i.tool_name, queue)
    }
    return {}
  }

  const baseCtx = (toolName: string): ToolContext => {
    const role = authorQueue.get(PREFIX + toolName)?.shift() ?? 'director'
    return {
      projectId: () => projectId,
      author: () => AGENT_ROLES[role]?.name ?? role,
      onEdit: () => { run.edits++; publish(c) },
      showMedia: (caption, jpeg) => pushEntry(c, { kind: 'media', id: shortId(), agent: AGENT_ROLES[role]?.name ?? role, caption, dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, at: Date.now() }),
      propose: (plan) => new Promise<string>((resolve) => {
        const entryId = shortId()
        pushEntry(c, { kind: 'plan', id: entryId, title: plan.title, summary: plan.summary, steps: plan.steps, state: 'pending', at: Date.now() })
        run.status = 'waiting'
        state.pendingPlan = { entryId, resolve }
        publish(c)
        notify('Claude espera tu aprobación', plan.title)
        app.dock?.bounce('informational')
        abort.signal.addEventListener('abort', () => resolve('rechazado'), { once: true })
      })
    }
  }

  const server = createSdkMcpServer({
    name: SERVER,
    version: '0.1.0',
    tools: TOOLS.map((def) => tool(def.name, def.description, def.shape, (args) => runTool(def, args, baseCtx(def.name)) as any, { annotations: { readOnlyHint: !!def.readOnly } }))
  })

  const env: Record<string, string | undefined> = {
    ...process.env,
    CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1',
    CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS: '6',
    CLAUDE_AGENT_SDK_DISABLE_BUILTIN_AGENTS: '1',
    // Sin segundo plano: si el Director termina su turno, la corrida se cierra y cortaría a los agentes que siguen trabajando.
    // En paralelo siguen pudiendo trabajar: varias llamadas a Agent en un mismo mensaje.
    CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
    CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND: '1'
  }
  const apiKey = getSecret('anthropicKey')
  if (apiKey) env.ANTHROPIC_API_KEY = apiKey

  const agentByToolUse = new Map<string, AgentState>()
  const findAgent = (parent: string | null | undefined): AgentState => (parent && agentByToolUse.get(parent)) || director

  const q = query({
    prompt,
    options: {
      abortController: abort,
      cwd: projectDir(projectId),
      agent: 'director',
      model: settings.directorModel,
      agents: teamAgents(project, style, brand, settings, planFirst),
      mcpServers: { [SERVER]: server },
      tools: ['Agent'],
      allowedTools: [`${PREFIX}*`, 'Agent'],
      disallowedTools: ['Agent(fork)'],
      permissionMode: 'dontAsk',
      settingSources: [],
      maxBudgetUsd: settings.maxBudgetUsd,
      env,
      pathToClaudeCodeExecutable: claudeExecutable(),
      hooks: { PreToolUse: [{ hooks: [preToolUse] }] },
      resume: opts.fresh ? undefined : c.sessionId
    }
  })
  state.q = q
  // Con clave se cobra por uso; sin ella, la sesión de Claude Code dice si entra con un plan (Pro, Max…).
  run.billing = apiKey ? 'api' : undefined
  if (!apiKey) {
    void q.accountInfo().then((info) => {
      run.billing = info.subscriptionType ? 'plan' : 'api'
      run.planName = info.subscriptionType
      publish(c)
    }).catch(() => { /* sin datos de cuenta, se muestra el costo tal cual */ })
  }

  const finish = (status: Run['status'], message?: string) => {
    run.status = status
    run.endedAt = Date.now()
    for (const a of run.agents) {
      if (a.status === 'working') { a.status = status === 'done' ? 'done' : 'error'; a.endedAt = Date.now() }
      if (a.key === 'director' && status === 'done') a.activity = 'Terminó'
    }
    active.delete(projectId)
    if (message) pushEntry(c, { kind: 'error', id: shortId(), text: message, at: Date.now() })
    persist(c)
    publish(c)
    if (status === 'done') notify('Edición lista', `${project.name}: ${run.edits} cambios`)
    else if (status === 'error') notify('La edición se detuvo', message ?? project.name)
  }

  void (async () => {
    try {
      for await (const raw of q) {
        const msg = raw as any
        if (msg.session_id) c.sessionId = msg.session_id
        if (msg.type === 'assistant') {
          const agent = findAgent(msg.parent_tool_use_id)
          for (const block of msg.message.content ?? []) {
            if (block.type === 'text' && block.text?.trim()) {
              if (!msg.parent_tool_use_id) pushEntry(c, { kind: 'text', id: shortId(), agent: agent.role, text: block.text, at: Date.now() })
            } else if (block.type === 'tool_use') {
              if (block.name === 'Agent' || block.name === 'Task') {
                const role = block.input?.subagent_type ?? 'agente'
                const child: AgentState = { key: block.id, role, status: 'working', activity: block.input?.description ?? 'Empezando', tools: 0, startedAt: Date.now() }
                agentByToolUse.set(block.id, child)
                run.agents.push(child)
                director.activity = `Coordinando a ${AGENT_ROLES[role]?.name ?? role}`
              } else if (block.name.startsWith(PREFIX)) {
                const name = block.name.slice(PREFIX.length)
                agent.tools++
                agent.activity = describeActivity(name, block.input)
              }
            }
          }
          publish(c)
        } else if (msg.type === 'user') {
          for (const block of msg.message?.content ?? []) {
            if (block.type !== 'tool_result') continue
            const child = agentByToolUse.get(block.tool_use_id)
            if (child && child.status === 'working') {
              const payload = JSON.stringify(block.content ?? '')
              if (payload.includes('async_launched')) continue
              child.status = block.is_error ? 'error' : 'done'
              child.endedAt = Date.now()
              child.activity = block.is_error ? 'Se detuvo por un error' : 'Terminó'
              const text = Array.isArray(block.content) ? block.content.find((b: any) => b.type === 'text')?.text : block.content
              if (typeof text === 'string' && text.trim() && !/^Async agent launched/.test(text)) pushEntry(c, { kind: 'text', id: shortId(), agent: child.role, text: text.replace(/agentId:[\s\S]*$/, '').trim().slice(0, 1500), at: Date.now() })
            }
          }
          publish(c)
        } else if (msg.type === 'system' && msg.subtype === 'task_notification') {
          const child = msg.tool_use_id ? agentByToolUse.get(msg.tool_use_id) : undefined
          if (child && child.status === 'working') {
            child.status = msg.status === 'completed' ? 'done' : 'error'
            child.endedAt = Date.now()
            child.activity = msg.status === 'completed' ? 'Terminó' : 'Se detuvo'
            if (msg.summary?.trim()) pushEntry(c, { kind: 'text', id: shortId(), agent: child.role, text: msg.summary.trim().slice(0, 1500), at: Date.now() })
            publish(c)
          }
        } else if (msg.type === 'result') {
          run.costUsd = msg.total_cost_usd
          run.inputTokens = (msg.usage?.input_tokens ?? 0) + (msg.usage?.cache_read_input_tokens ?? 0) + (msg.usage?.cache_creation_input_tokens ?? 0)
          run.outputTokens = msg.usage?.output_tokens
          if (msg.subtype !== 'success') {
            const reason = msg.subtype === 'error_max_budget_usd' ? (run.billing === 'plan' ? `Se alcanzó el tope de esta corrida (el equivalente a US$${settings.maxBudgetUsd} de uso de tu plan). Puedes subirlo en Ajustes.` : `Se alcanzó el tope de US$${settings.maxBudgetUsd} de esta corrida. Puedes subirlo en Ajustes.`) : msg.errors?.join(' ') || 'La corrida terminó con un error.'
            return finish(msg.subtype === 'error_max_budget_usd' ? 'stopped' : 'error', reason)
          }
          return finish('done')
        }
      }
      finish(abort.signal.aborted ? 'stopped' : 'done')
    } catch (err: any) {
      if (abort.signal.aborted) return finish('stopped')
      const text = String(err?.message ?? err)
      finish('error', /auth|login|api key|credential/i.test(text) ? `Claude no pudo autenticarse. Inicia sesión en Claude Code o agrega una clave en Ajustes. Detalle: ${text}` : text)
    }
  })()

  return run
}

export function stopRun(projectId: string) {
  const state = active.get(projectId)
  if (!state) return
  state.abort.abort()
  state.pendingPlan?.resolve('rechazado')
}

export function answerPlan(projectId: string, entryId: string, decision: 'approved' | 'changes' | 'rejected', feedback?: string) {
  const state = active.get(projectId)
  if (!state?.pendingPlan || state.pendingPlan.entryId !== entryId) throw new Error('Ese plan ya no está pendiente')
  const c = getConversation(projectId)
  const entry = c.entries.find((e) => e.id === entryId)
  if (entry?.kind === 'plan') { entry.state = decision; entry.feedback = feedback }
  state.run.status = 'running'
  const resolve = state.pendingPlan.resolve
  state.pendingPlan = undefined
  publish(c)
  resolve(decision === 'approved' ? 'aprobado' : decision === 'changes' ? `El usuario pide estos cambios al plan: ${feedback}` : 'rechazado: no continúes y termina.')
}

/** Revierte todo lo que hizo una corrida. */
export function revertRun(projectId: string, runId: string) {
  const c = getConversation(projectId)
  const run = c.runs.find((r) => r.id === runId)
  if (!run) throw new Error('No encontré esa corrida')
  restore(projectId, run.checkpointId, `Revertir: ${run.prompt.slice(0, 40)}`)
  run.reverted = true
  persist(c)
  publish(c)
}

export function resetConversation(projectId: string) {
  const c = getConversation(projectId)
  c.sessionId = undefined
  c.entries = []
  persist(c)
  publish(c)
}
