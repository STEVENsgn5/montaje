// Fuente de verdad de los proyectos: aplica operaciones, guarda historial y persiste en disco.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { rename as renameAsync, writeFile as writeFileAsync } from 'node:fs/promises'
import { join } from 'node:path'
import { produce } from 'immer'
import { applyOps, createTracks, ctxLast, type Placement } from '@shared/ops'
import { findFormat } from '@shared/presets'
import { projectDuration } from '@shared/timeline'
import type { HistoryEntry, OpCall, Project, ProjectSummary, Recipe } from '@shared/types'
import { broadcast } from './bus'
import { projectDir, projectsDir, shortId } from './paths'

interface Snapshot { entry: HistoryEntry; project: Project }
interface Open { project: Project; undo: Snapshot[]; redo: Snapshot[]; history: Snapshot[] }

const MAX_HISTORY = 80
/** En disco solo se guardan los últimos pasos: serializar 80 copias del proyecto bloqueaba el proceso principal. */
const MAX_PERSISTED_HISTORY = 25
const PROJECT_DEBOUNCE_MS = 300
const HISTORY_DEBOUNCE_MS = 3000
const historyTimers = new Map<string, NodeJS.Timeout>()
const open = new Map<string, Open>()
const timers = new Map<string, NodeJS.Timeout>()
let activeId: string | null = null

export const getActiveProjectId = () => activeId
export const setActiveProjectId = (id: string | null) => { activeId = id }

function atomicWrite(path: string, data: string) {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

const writeChains = new Map<string, Promise<void>>()
/** Escribe en segundo plano, en orden por archivo para que una escritura vieja no pise a una nueva. */
function atomicWriteAsync(path: string, data: string): Promise<void> {
  const run = async () => {
    const tmp = `${path}.${process.pid}.tmp`
    await writeFileAsync(tmp, data)
    await renameAsync(tmp, path)
  }
  const next = (writeChains.get(path) ?? Promise.resolve()).catch(() => undefined).then(run)
  writeChains.set(path, next)
  void next.catch(() => undefined).finally(() => { if (writeChains.get(path) === next) writeChains.delete(path) })
  return next
}

function persist(id: string) {
  const state = open.get(id)
  if (!state) return
  clearTimeout(timers.get(id))
  timers.set(id, setTimeout(() => {
    timers.delete(id)
    const st = open.get(id)
    if (!st) return
    // Un solo proyecto por vez en el hilo principal; la escritura va en segundo plano.
    const data = JSON.stringify(st.project)
    void atomicWriteAsync(join(projectDir(id), 'project.json'), data).catch(() => undefined)
  }, PROJECT_DEBOUNCE_MS))
  // El historial pesa mucho más que el proyecto: se guarda con menos frecuencia.
  clearTimeout(historyTimers.get(id))
  historyTimers.set(id, setTimeout(() => {
    historyTimers.delete(id)
    const st = open.get(id)
    if (!st) return
    const data = JSON.stringify(st.history.slice(-MAX_PERSISTED_HISTORY))
    void atomicWriteAsync(join(projectDir(id), 'history.json'), data).catch(() => undefined)
  }, HISTORY_DEBOUNCE_MS))
}

export function flushAll() {
  for (const t of [...timers.values(), ...historyTimers.values()]) clearTimeout(t)
  timers.clear()
  historyTimers.clear()
  for (const [id, state] of open) {
    try {
      atomicWrite(join(projectDir(id), 'project.json'), JSON.stringify(state.project))
      atomicWrite(join(projectDir(id), 'history.json'), JSON.stringify(state.history.slice(-MAX_PERSISTED_HISTORY)))
    } catch { /* proyecto borrado */ }
  }
}

function load(id: string): Open {
  const cached = open.get(id)
  if (cached) return cached
  const file = join(projectDir(id), 'project.json')
  if (!existsSync(file)) throw new Error(`No existe el proyecto ${id}`)
  const project: Project = JSON.parse(readFileSync(file, 'utf8'))
  let history: Snapshot[] = []
  try { history = JSON.parse(readFileSync(join(projectDir(id), 'history.json'), 'utf8')) } catch { /* proyecto sin historial */ }
  const state: Open = { project, undo: history.slice(-40), redo: [], history }
  open.set(id, state)
  return state
}

function notify(project: Project) {
  broadcast('project:changed', project)
}

export function getProject(id: string): Project { return load(id).project }

export function createProject(name: string, recipe: Recipe): Project {
  const id = shortId()
  mkdirSync(projectDir(id), { recursive: true })
  const ctx = { id: shortId, author: 'Tú' }
  const project: Project = {
    id, name, createdAt: Date.now(), updatedAt: Date.now(), format: findFormat(recipe.formatId), recipe,
    assets: [], tracks: createTracks(ctx), mattes: []
  }
  open.set(id, { project, undo: [], redo: [], history: [] })
  atomicWrite(join(projectDir(id), 'project.json'), JSON.stringify(project))
  return project
}

export interface ApplyMeta { author: string; label: string; silent?: boolean }

/** Aplica operaciones como una sola acción deshacible. Devuelve el proyecto, el id del último clip creado y dónde quedaron los clips añadidos. */
export function apply(id: string, calls: OpCall[], meta: ApplyMeta): { project: Project; lastClipId?: string; placed: Placement[] } {
  const state = load(id)
  ctxLast.id = undefined
  const placed: Placement[] = []
  const next = produce(state.project, (draft) => {
    applyOps(draft, calls, { id: shortId, author: meta.author, placed })
    draft.updatedAt = Date.now()
  })
  const lastClipId = ctxLast.id
  if (!meta.silent) {
    const entry: HistoryEntry = { id: shortId(), label: meta.label, author: meta.author, at: Date.now(), kind: 'edit' }
    state.undo.push({ entry, project: state.project })
    if (state.undo.length > MAX_HISTORY) state.undo.shift()
    state.redo = []
    state.history.push({ entry, project: state.project })
    if (state.history.length > MAX_HISTORY) state.history.shift()
    broadcast('history:changed', { projectId: id, entry })
  }
  state.project = next
  persist(id)
  notify(next)
  return { project: next, lastClipId, placed }
}

export function checkpoint(id: string, label: string, author: string): HistoryEntry {
  const state = load(id)
  const entry: HistoryEntry = { id: shortId(), label, author, at: Date.now(), kind: 'checkpoint' }
  state.history.push({ entry, project: state.project })
  persist(id)
  broadcast('history:changed', { projectId: id, entry })
  return entry
}

export function undo(id: string): Project {
  const state = load(id)
  const snap = state.undo.pop()
  if (!snap) return state.project
  state.redo.push({ entry: snap.entry, project: state.project })
  state.project = snap.project
  persist(id)
  notify(state.project)
  return state.project
}

export function redo(id: string): Project {
  const state = load(id)
  const snap = state.redo.pop()
  if (!snap) return state.project
  state.undo.push({ entry: snap.entry, project: state.project })
  state.project = snap.project
  persist(id)
  notify(state.project)
  return state.project
}

export function history(id: string): HistoryEntry[] {
  return load(id).history.map((s) => s.entry).reverse()
}

/** Vuelve al estado anterior a una entrada del historial. Se puede deshacer. */
export function restore(id: string, entryId: string, label?: string): Project {
  const state = load(id)
  const snap = state.history.find((s) => s.entry.id === entryId)
  if (!snap) throw new Error('Esa versión ya no está en el historial')
  const entry: HistoryEntry = { id: shortId(), label: label ?? `Volver a: ${snap.entry.label}`, author: 'Tú', at: Date.now(), kind: 'restore' }
  state.undo.push({ entry, project: state.project })
  state.history.push({ entry, project: state.project })
  state.redo = []
  state.project = { ...snap.project, updatedAt: Date.now() }
  persist(id)
  notify(state.project)
  broadcast('history:changed', { projectId: id, entry })
  return state.project
}

function summarize(p: Project): ProjectSummary {
  const cover = p.assets.find((a) => a.id === p.coverAssetId)
  const coverPath = cover && (cover.kind === 'image' ? cover.path : join(projectDir(p.id), 'thumbs', `${cover.id}-cover.jpg`))
  return {
    id: p.id, name: p.name, updatedAt: p.updatedAt, format: p.format, duration: projectDuration(p),
    clips: p.tracks.reduce((n, t) => n + t.clips.length, 0), assets: p.assets.length, dir: projectDir(p.id),
    cover: coverPath && existsSync(coverPath) ? coverPath : undefined
  }
}

export function listProjects(): ProjectSummary[] {
  mkdirSync(projectsDir(), { recursive: true })
  const out: ProjectSummary[] = []
  for (const id of readdirSync(projectsDir())) {
    try {
      const cached = open.get(id)?.project
      out.push(summarize(cached ?? JSON.parse(readFileSync(join(projectDir(id), 'project.json'), 'utf8'))))
    } catch { /* carpeta incompleta */ }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function deleteProject(id: string) {
  clearTimeout(timers.get(id))
  clearTimeout(historyTimers.get(id))
  timers.delete(id)
  historyTimers.delete(id)
  open.delete(id)
  rmSync(projectDir(id), { recursive: true, force: true })
}
