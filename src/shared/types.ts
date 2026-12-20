// Modelo de datos de RawCut. Tiempos en segundos; posiciones normalizadas respecto al lienzo.

export interface SafeArea { top: number; bottom: number; left: number; right: number }

export interface Format {
  id: string
  name: string
  platform: string
  width: number
  height: number
  fps: number
  safeArea?: SafeArea
}

export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'spring'

export interface Keyframe {
  t: number // relativo al inicio del clip
  x?: number
  y?: number
  scale?: number
  rotation?: number
  opacity?: number
  ease?: Easing
}

export interface Transform {
  x: number // desplazamiento desde el centro, en fracción del lienzo
  y: number
  scale: number
  rotation: number
  opacity: number
  fit: 'cover' | 'contain'
  keyframes?: Keyframe[]
}

export interface ReframeSample { t: number; cx: number; cy: number; zoom: number } // t en tiempo de origen
export interface Reframe { samples: ReframeSample[] }

export interface ColorGrade {
  brightness: number
  contrast: number
  saturation: number
  temperature: number // -1 frío, 1 cálido
  vignette: number // 0..1
  /** Exposición en estops (-3..3). 0 = neutro. */
  exposure?: number
  /** Altas luces (-1..1): negativo recupera cielos quemados, positivo las aviva. */
  highlights?: number
  /** Sombras (-1..1): positivo sube las zonas oscuras, negativo las hunde. */
  shadows?: number
}

/** Fotograma clave de color; `t` relativo al inicio del clip. Solo las propiedades presentes se animan. */
export interface ColorKeyframe extends Partial<ColorGrade> {
  t: number
  ease?: Easing
}

export type MatteEffect = 'cutout' | 'blur_background' | 'dim_background'

export type Mask =
  | { type: 'shape'; shape: 'rect' | 'ellipse'; x: number; y: number; w: number; h: number; feather: number; invert: boolean }
  | { type: 'matte'; matteId: string; effect: MatteEffect; invert: boolean; feather: number; amount: number }

export type TransitionType = 'fade' | 'slide_left' | 'slide_up' | 'zoom' | 'wipe'
/** `start`: empieza en el corte (por defecto). `end`: termina justo en el corte. `center`: centrada en el corte (útil para cortes al beat). */
export type TransitionAnchor = 'start' | 'center' | 'end'
export interface Transition { type: TransitionType; duration: number; anchor?: TransitionAnchor }

export interface KenBurns { fromScale: number; toScale: number; fromX: number; toX: number; fromY: number; toY: number }

export interface ClipBase {
  id: string
  start: number
  duration: number
  label?: string
  author?: string
  /** Desactivado (tecla V): sigue en el timeline pero no se ve ni se oye. */
  disabled?: boolean
}

export interface VisualProps {
  transform: Transform
  fadeIn?: number
  fadeOut?: number
  transitionIn?: Transition
  mask?: Mask
  color?: ColorGrade
  colorKeyframes?: ColorKeyframe[]
}

export interface AudioProps {
  volume: number
  audioFadeIn?: number
  audioFadeOut?: number
  /** Tramos (relativos al clip) donde el volumen baja, por ejemplo música bajo la voz. */
  duck?: { start: number; end: number; level: number }[]
}

export interface VideoClip extends ClipBase, VisualProps, AudioProps {
  type: 'video'
  assetId: string
  in: number
  speed: number
  reframe?: Reframe
}

export interface ImageClip extends ClipBase, VisualProps {
  type: 'image'
  assetId: string
  kenBurns?: KenBurns
}

export interface AudioClip extends ClipBase, AudioProps {
  type: 'audio'
  assetId: string
  in: number
  speed: number
}

export interface TextStyle {
  font: string
  weight: number
  size: number // fracción de la altura del lienzo
  color: string
  align: 'left' | 'center' | 'right'
  x: number // ancla 0..1
  y: number
  maxWidth: number
  background?: string
  padding: number
  radius: number
  shadow: boolean
  uppercase: boolean
  letterSpacing: number
  animationIn: 'none' | 'fade' | 'up' | 'pop' | 'typewriter'
  animationOut: 'none' | 'fade'
}

export interface TextClip extends ClipBase {
  type: 'text'
  text: string
  style: TextStyle
}

export interface CaptionWord { text: string; s: number; e: number } // relativos al clip

export interface CaptionStyle {
  preset: string
  font: string
  weight: number
  size: number
  color: string
  highlight: string
  background?: string
  outline?: { color: string; width: number }
  shadow: boolean
  uppercase: boolean
  y: number
  maxWords: number
  maxChars: number
  animation: 'none' | 'pop' | 'karaoke' | 'fade'
}

export interface CaptionClip extends ClipBase {
  type: 'captions'
  words: CaptionWord[]
  style: CaptionStyle
}

export type Clip = VideoClip | ImageClip | AudioClip | TextClip | CaptionClip

export interface Track {
  id: string
  kind: 'video' | 'audio' | 'text'
  name: string
  muted?: boolean
  hidden?: boolean
  locked?: boolean
  clips: Clip[]
}

export interface AssetAnalysis {
  status: 'none' | 'running' | 'ready' | 'error'
  error?: string
  words?: number
  language?: string
  silences?: number
  scenes?: number
  loudness?: number
}

export interface Asset {
  id: string
  kind: 'video' | 'image' | 'audio'
  name: string
  path: string
  duration: number
  width: number
  height: number
  fps: number
  rotation: number
  hasAudio: boolean
  codec?: string
  origin: 'import' | 'generated'
  prompt?: string
  /** Escena animada de la que salió este video o esta voz. */
  sceneId?: string
  analysis: AssetAnalysis
}

export interface Matte {
  id: string
  assetId: string
  mode: 'person' | 'subject'
  fps: number
  start: number
  frames: number
  width: number
  height: number
  dir: string
}

export interface Recipe {
  formatId: string
  styleId?: string
  brandId?: string
  animFormatId?: string
}

/** Escena de un video animado: una página HTML que RawCut graba cuadro a cuadro. */
export interface AnimScene {
  id: string
  title: string
  narration: string
  status: 'draft' | 'rendering' | 'ready' | 'error'
  error?: string
  assetId?: string
  voiceAssetId?: string
  voiceDuration?: number
  /** Narración con la que se generó la voz: si cambia, la voz se vuelve a generar. */
  voiceText?: string
  duration?: number
  updatedAt: number
}

export interface ProjectAnimation {
  formatId: string
  voice: boolean
  scenes: AnimScene[]
}

export interface AnimFormat {
  id: string
  name: string
  category: '2D' | '3D'
  description: string
  accent: string
  formats: string[]
  tags: string[]
  template: { id: string; title: string; narration: string }[]
  skill: string
  example?: { path: string; posterPath?: string; width: number; height: number; duration: number }
}

export interface Project {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  format: Format
  recipe: Recipe
  assets: Asset[]
  tracks: Track[]
  mattes: Matte[]
  coverAssetId?: string
  animation?: ProjectAnimation
}

export interface ProjectSummary {
  id: string
  name: string
  updatedAt: number
  format: Format
  duration: number
  clips: number
  assets: number
  cover?: string
  dir: string
}

export interface HistoryEntry {
  id: string
  label: string
  author: string
  at: number
  kind: 'edit' | 'checkpoint' | 'restore'
}

export interface TranscriptWord { w: string; s: number; e: number }

export interface AssetData {
  silences: { s: number; e: number }[]
  scenes: number[]
  peaksPerSecond: number
  loudness?: number
}

// ---- Biblioteca ----

export interface StyleParams {
  pace: { targetShot: number; removeSilences: boolean; silenceMin: number; padding: number; removeFillers: boolean }
  captions?: string
  zooms: { enabled: boolean; every: number; amount: number }
  broll: { enabled: boolean; every: number; prompt: string }
  color?: Partial<ColorGrade>
  transition?: TransitionType | 'cut'
  music: { enabled: boolean; mood: string; level: number }
  durationTarget?: { min: number; max: number }
}

export interface StyleExample {
  id: string
  /** reference: video del que sale el estilo. demo: video generado con el estilo. */
  kind: 'reference' | 'demo'
  title: string
  file: string
  poster: string
  duration: number
  width: number
  height: number
  source?: string
  addedAt: number
  /** Rutas absolutas; se calculan al leer el estilo y no se guardan. */
  path?: string
  posterPath?: string
}

export interface Style {
  id: string
  name: string
  description: string
  collection: string
  favorite: boolean
  accent: string
  formats: string[]
  params: StyleParams
  skill: string // cuerpo de SKILL.md
  examples?: StyleExample[]
  builtin?: boolean
  updatedAt: number
}

export interface Brand {
  id: string
  name: string
  description: string
  colors: string[]
  fonts: string[]
  logoPath?: string
  rules: string
  favorite: boolean
  updatedAt: number
}

export interface SavedRecipe {
  id: string
  name: string
  formatId: string
  styleId?: string
  brandId?: string
  brief: string
  favorite: boolean
}

// ---- Agentes ----

export type AgentStatus = 'idle' | 'working' | 'done' | 'error'

export interface AgentState {
  key: string // tool_use_id del subagente, o "director"
  role: string
  status: AgentStatus
  activity: string
  tools: number
  startedAt: number
  endedAt?: number
}

export type RunEntry =
  | { kind: 'user'; id: string; text: string; at: number }
  | { kind: 'text'; id: string; agent: string; text: string; at: number }
  | { kind: 'plan'; id: string; title: string; summary: string; steps: string[]; state: 'pending' | 'approved' | 'changes' | 'rejected'; feedback?: string; at: number }
  | { kind: 'media'; id: string; agent: string; caption: string; dataUrl: string; at: number }
  | { kind: 'error'; id: string; text: string; at: number }

export interface Run {
  id: string
  projectId: string
  status: 'running' | 'waiting' | 'done' | 'stopped' | 'error'
  prompt: string
  startedAt: number
  endedAt?: number
  agents: AgentState[]
  edits: number
  checkpointId: string
  /** Lo que costaría la corrida con precios de pago por uso. Con el plan de Claude es solo una referencia. */
  costUsd?: number
  /** 'plan': va por la suscripción de Claude (no se cobra aparte); 'api': se cobra a la clave de Anthropic. */
  billing?: 'plan' | 'api'
  planName?: string
  inputTokens?: number
  outputTokens?: number
  reverted?: boolean
}

export interface Conversation {
  projectId: string
  sessionId?: string
  entries: RunEntry[]
  runs: Run[]
}

export interface Job {
  id: string
  projectId?: string
  kind: 'analysis' | 'matte' | 'export' | 'image' | 'reframe'
  title: string
  progress: number // 0..1, -1 indeterminado
  status: 'running' | 'done' | 'error'
  detail?: string
  outPath?: string
}

export interface Settings {
  anthropicKeySet: boolean
  geminiKeySet: boolean
  directorModel: string
  workerModel: string
  fastModel: string
  imageModel: string
  maxBudgetUsd: number
  locale: string
  planFirst: boolean
  mcpEnabled: boolean
  mcpPort: number
}

export interface ExportPreset {
  id: string
  name: string
  detail: string
  scale: number
  bitrate: number
  audioBitrate: string
}

export type OpCall = { op: string; args: Record<string, any> }
