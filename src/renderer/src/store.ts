import { create } from 'zustand'
import type { AnimFormat, Brand, Conversation, HistoryEntry, Job, OpCall, Project, ProjectSummary, SavedRecipe, Settings, Style } from '@shared/types'
import { player } from './engine/player'

export const rpc = window.montaje.rpc

export type Section = 'projects' | 'animations' | 'styles' | 'brands' | 'recipes' | 'settings'
export type LeftTab = 'scenes' | 'media' | 'audio' | 'text' | 'captions' | 'transitions' | 'filters' | 'smart'
export type RightTab = 'claude' | 'inspector' | 'history'
export type InspectorTab = 'video' | 'audio' | 'speed' | 'animation' | 'adjust' | 'text' | 'captions'

interface State {
  route: 'home' | 'editor'
  section: Section
  projects: ProjectSummary[]
  project: Project | null
  styles: Style[]
  animFormats: AnimFormat[]
  brands: Brand[]
  recipes: SavedRecipe[]
  settings: Settings | null
  conversation: Conversation | null
  history: HistoryEntry[]
  jobs: Record<string, Job>
  /** Clip principal de la selección: el que muestra Propiedades. */
  selection: string | null
  /** Todos los clips seleccionados, incluido el principal. */
  selected: string[]
  leftTab: LeftTab
  rightTab: RightTab
  inspectorTab: InspectorTab
  tool: 'select' | 'blade'
  /** Imán de la pista principal (P): borrar en ella cierra el hueco. */
  magnet: boolean
  /** Ajuste automático (N) al mover y recortar. */
  snap: boolean
  showSafe: boolean
  sheet: null | 'new' | 'export' | 'shortcuts' | { kind: 'style'; style: Style } | { kind: 'brand'; brand: Brand } | { kind: 'image' }
  toast: { text: string; action?: { label: string; run: () => void } } | null
  /** Texto que el panel de Claude pone en su caja al abrirse (por ejemplo, desde una escena). */
  composerDraft: string | null
  /** Cómo abre la hoja de nuevo proyecto: editar material o crear un video animado con un formato. */
  newProjectPreset: { mode: 'edit' | 'anim'; animFormatId?: string } | null
  set: (patch: Partial<State>) => void
  select: (ids: string[], primary?: string | null) => void
  loadLibrary: () => Promise<void>
  loadProjects: () => Promise<void>
  openProject: (id: string) => Promise<void>
  closeProject: () => Promise<void>
  edit: (calls: OpCall[], label: string) => Promise<void>
  runTool: (name: string, args?: Record<string, unknown>) => Promise<string | null>
  notify: (text: string, action?: { label: string; run: () => void }) => void
  fail: (err: unknown) => void
}

let toastTimer: ReturnType<typeof setTimeout> | undefined

export const useApp = create<State>((set, get) => ({
  route: 'home',
  section: 'projects',
  projects: [],
  project: null,
  styles: [],
  animFormats: [],
  brands: [],
  recipes: [],
  settings: null,
  conversation: null,
  history: [],
  jobs: {},
  selection: null,
  selected: [],
  leftTab: 'media',
  rightTab: 'claude',
  inspectorTab: 'video',
  tool: 'select',
  magnet: true,
  snap: true,
  showSafe: false,
  sheet: null,
  toast: null,
  composerDraft: null,
  newProjectPreset: null,
  set: (patch) => set(patch),
  select: (ids, primary) => set({ selected: ids, selection: primary === undefined ? ids.at(-1) ?? null : primary }),
  loadLibrary: async () => {
    const [styles, brands, recipes, settings, animFormats] = await Promise.all([rpc<Style[]>('library.styles'), rpc<Brand[]>('library.brands'), rpc<SavedRecipe[]>('library.recipes'), rpc<Settings>('settings.get'), rpc<AnimFormat[]>('anim.formats')])
    set({ styles, brands, recipes, settings, animFormats })
  },
  loadProjects: async () => set({ projects: await rpc<ProjectSummary[]>('projects.list') }),
  openProject: async (id) => {
    const project = await rpc<Project>('projects.open', id)
    const [conversation, history] = await Promise.all([rpc<Conversation>('agents.conversation', id), rpc<HistoryEntry[]>('projects.history', id)])
    await get().loadProjects()
    player.setProject(project)
    player.seek(0)
    set({ project, conversation, history, route: 'editor', selection: null, selected: [], rightTab: 'claude', leftTab: project.animation ? 'scenes' : 'media' })
  },
  closeProject: async () => {
    player.pause()
    await rpc('projects.close')
    set({ project: null, conversation: null, route: 'home', selection: null, selected: [] })
    void get().loadProjects()
  },
  edit: async (calls, label) => {
    const p = get().project
    if (!p) return
    try {
      await rpc('projects.apply', p.id, calls, label)
    } catch (err) {
      get().fail(err)
    }
  },
  runTool: async (name, args = {}) => {
    const p = get().project
    if (!p) return null
    try {
      const res = await rpc<{ content: { type: string; text?: string }[]; isError?: boolean }>('tools.run', p.id, name, args)
      const text = res.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
      if (res.isError) {
        get().notify(text)
        return null
      }
      return text
    } catch (err) {
      get().fail(err)
      return null
    }
  },
  notify: (text, action) => {
    clearTimeout(toastTimer)
    set({ toast: { text, action } })
    toastTimer = setTimeout(() => set({ toast: null }), action ? 8000 : 4000)
  },
  fail: (err) => {
    const raw = err instanceof Error ? err.message : String(err)
    get().notify(raw.replace(/^Error invoking remote method 'rpc': (Error: )?/, ''))
  }
}))

export const isTyping = (el: EventTarget | null) => {
  const node = el as HTMLElement | null
  return !!node && (['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.isContentEditable)
}

export function bindEvents() {
  const { on } = window.montaje
  on('project:changed', (p: Project) => {
    const s = useApp.getState()
    if (s.project?.id !== p.id) return
    // Si los agentes borran un clip seleccionado, sale de la selección.
    const alive = new Set(p.tracks.flatMap((t) => t.clips.map((c) => c.id)))
    const selected = s.selected.filter((id) => alive.has(id))
    useApp.setState({ project: p, selected, selection: s.selection && alive.has(s.selection) ? s.selection : selected.at(-1) ?? null })
    player.setProject(p)
  })
  on('history:changed', ({ projectId, entry }: { projectId: string; entry: HistoryEntry }) => {
    const s = useApp.getState()
    if (s.project?.id === projectId) useApp.setState({ history: [entry, ...s.history] })
  })
  on('agents:update', (c: Conversation) => {
    const s = useApp.getState()
    if (s.project?.id === c.projectId) useApp.setState({ conversation: { ...c } })
  })
  on('job:update', (job: Job) => {
    const s = useApp.getState()
    useApp.setState({ jobs: { ...s.jobs, [job.id]: job } })
  })
  on('export:done', ({ outPath }: { outPath: string }) => {
    useApp.getState().notify('Video exportado', { label: 'Mostrar en Finder', run: () => void rpc('reveal', outPath) })
  })
  on('menu', (cmd: string) => {
    const s = useApp.getState()
    const typing = isTyping(document.activeElement)
    // En un campo de texto, deshacer y seleccionar todo actúan sobre el texto, no sobre el video.
    if (typing && (cmd === 'undo' || cmd === 'redo' || cmd === 'selectAll')) {
      document.execCommand(cmd)
      return
    }
    if (cmd === 'new') s.set({ sheet: 'new' })
    if (cmd === 'shortcuts') s.set({ sheet: 'shortcuts' })
    if (!s.project) return
    if (cmd === 'export') s.set({ sheet: 'export' })
    if (cmd === 'undo') void rpc('projects.undo', s.project.id)
    if (cmd === 'redo') void rpc('projects.redo', s.project.id)
    if (cmd === 'save') s.notify('RawCut guarda cada cambio al instante')
    if (cmd === 'import') {
      void rpc<string[]>('media.pick').then((paths) => (paths.length ? rpc('media.import', s.project!.id, paths) : null)).catch(s.fail)
      s.set({ leftTab: 'media' })
    }
    if (cmd === 'selectAll') {
      const ids = s.project.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id))
      s.select(ids)
    }
    if (cmd === 'fullscreen') void document.querySelector('.viewer-box')?.requestFullscreen()
  })
}
