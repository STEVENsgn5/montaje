import { create } from 'zustand'
import type { Brand, Conversation, HistoryEntry, Job, OpCall, Project, ProjectSummary, SavedRecipe, Settings, Style } from '@shared/types'
import { player } from './engine/player'

export const rpc = window.montaje.rpc

export type Section = 'projects' | 'styles' | 'brands' | 'recipes' | 'settings'
export type LeftTab = 'media' | 'transcript'
export type RightTab = 'claude' | 'inspector' | 'history'

interface State {
  route: 'home' | 'editor'
  section: Section
  projects: ProjectSummary[]
  project: Project | null
  styles: Style[]
  brands: Brand[]
  recipes: SavedRecipe[]
  settings: Settings | null
  conversation: Conversation | null
  history: HistoryEntry[]
  jobs: Record<string, Job>
  selection: string | null
  leftTab: LeftTab
  rightTab: RightTab
  tool: 'select' | 'blade'
  showSafe: boolean
  sheet: null | 'new' | 'export' | { kind: 'style'; style: Style } | { kind: 'brand'; brand: Brand } | { kind: 'image' }
  toast: { text: string; action?: { label: string; run: () => void } } | null
  set: (patch: Partial<State>) => void
  loadLibrary: () => Promise<void>
  loadProjects: () => Promise<void>
  openProject: (id: string) => Promise<void>
  closeProject: () => Promise<void>
  edit: (calls: OpCall[], label: string) => Promise<void>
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
  brands: [],
  recipes: [],
  settings: null,
  conversation: null,
  history: [],
  jobs: {},
  selection: null,
  leftTab: 'media',
  rightTab: 'claude',
  tool: 'select',
  showSafe: false,
  sheet: null,
  toast: null,
  set: (patch) => set(patch),
  loadLibrary: async () => {
    const [styles, brands, recipes, settings] = await Promise.all([rpc<Style[]>('library.styles'), rpc<Brand[]>('library.brands'), rpc<SavedRecipe[]>('library.recipes'), rpc<Settings>('settings.get')])
    set({ styles, brands, recipes, settings })
  },
  loadProjects: async () => set({ projects: await rpc<ProjectSummary[]>('projects.list') }),
  openProject: async (id) => {
    const project = await rpc<Project>('projects.open', id)
    const [conversation, history] = await Promise.all([rpc<Conversation>('agents.conversation', id), rpc<HistoryEntry[]>('projects.history', id)])
    await get().loadProjects()
    player.setProject(project)
    player.seek(0)
    set({ project, conversation, history, route: 'editor', selection: null, rightTab: 'claude', leftTab: 'media' })
  },
  closeProject: async () => {
    player.pause()
    await rpc('projects.close')
    set({ project: null, conversation: null, route: 'home', selection: null })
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

export function bindEvents() {
  const { on } = window.montaje
  on('project:changed', (p: Project) => {
    const s = useApp.getState()
    if (s.project?.id === p.id) {
      useApp.setState({ project: p })
      player.setProject(p)
    }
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
    if (cmd === 'new') s.set({ sheet: 'new' })
    if (cmd === 'export' && s.project) s.set({ sheet: 'export' })
    if (cmd === 'undo' && s.project) void rpc('projects.undo', s.project.id)
    if (cmd === 'redo' && s.project) void rpc('projects.redo', s.project.id)
  })
}
