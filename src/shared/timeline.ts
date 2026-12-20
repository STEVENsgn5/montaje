// Funciones puras sobre el timeline. Las usan el compositor, las herramientas y la interfaz.
import type {
  CaptionClip, CaptionStyle, CaptionWord, Clip, ColorGrade, ColorKeyframe, Easing, Keyframe, Project, TranscriptWord, Transform, VideoClip, ImageClip
} from './types'
import { NEUTRAL_COLOR } from './presets'

export const clipEnd = (c: Clip): number => c.start + c.duration

export const projectDuration = (p: Project): number =>
  p.tracks.reduce((max, t) => t.clips.reduce((m, c) => Math.max(m, clipEnd(c)), max), 0)

export function fmtTime(t: number, fps?: number): string {
  const safe = Math.max(0, t)
  const m = Math.floor(safe / 60)
  const s = Math.floor(safe % 60)
  const pad = (n: number) => String(n).padStart(2, '0')
  if (fps) return `${pad(m)}:${pad(s)}:${pad(Math.floor((safe % 1) * fps))}`
  return `${pad(m)}:${pad(s)}.${Math.floor((safe % 1) * 10)}`
}

export function ease(kind: Easing | undefined, x: number): number {
  const p = Math.min(1, Math.max(0, x))
  switch (kind) {
    case 'linear': return p
    case 'easeIn': return p * p * p
    case 'easeOut': return 1 - Math.pow(1 - p, 3)
    case 'spring': return 1 - Math.exp(-6 * p) * Math.cos(9 * p)
    default: return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
  }
}

function sampleProperty(keys: Keyframe[], prop: 'x' | 'y' | 'scale' | 'rotation' | 'opacity', t: number, base: number): number {
  const list = keys.filter((k) => k[prop] !== undefined)
  if (!list.length) return base
  if (t <= list[0].t) return list[0][prop] as number
  for (let i = 1; i < list.length; i++) {
    if (t <= list[i].t) {
      const a = list[i - 1]
      const b = list[i]
      const span = Math.max(1e-4, b.t - a.t)
      return (a[prop] as number) + ((b[prop] as number) - (a[prop] as number)) * ease(b.ease, (t - a.t) / span)
    }
  }
  return list[list.length - 1][prop] as number
}

export function transformAt(tr: Transform, t: number): Transform {
  if (!tr.keyframes?.length) return tr
  const k = [...tr.keyframes].sort((a, b) => a.t - b.t)
  return {
    ...tr,
    x: sampleProperty(k, 'x', t, tr.x),
    y: sampleProperty(k, 'y', t, tr.y),
    scale: sampleProperty(k, 'scale', t, tr.scale),
    rotation: sampleProperty(k, 'rotation', t, tr.rotation),
    opacity: sampleProperty(k, 'opacity', t, tr.opacity)
  }
}

const COLOR_PROPS = ['brightness', 'contrast', 'saturation', 'temperature', 'vignette', 'exposure', 'highlights', 'shadows'] as const

/** Color del clip en el instante local `t`, aplicando los fotogramas clave de color si existen. */
export function colorAt(clip: { color?: ColorGrade; colorKeyframes?: ColorKeyframe[] }, t: number): ColorGrade | undefined {
  const keys = clip.colorKeyframes
  if (!keys?.length) return clip.color
  const sorted = [...keys].sort((a, b) => a.t - b.t)
  const out: ColorGrade = { ...NEUTRAL_COLOR, ...clip.color }
  for (const prop of COLOR_PROPS) {
    const list = sorted.filter((k) => k[prop] !== undefined)
    if (!list.length) continue
    if (t <= list[0].t) { out[prop] = list[0][prop] as number; continue }
    let v = list[list.length - 1][prop] as number
    for (let i = 1; i < list.length; i++) {
      if (t <= list[i].t) {
        const a = list[i - 1], b = list[i]
        const span = Math.max(1e-4, b.t - a.t)
        v = (a[prop] as number) + ((b[prop] as number) - (a[prop] as number)) * ease(b.ease, (t - a.t) / span)
        break
      }
    }
    out[prop] = v
  }
  return out
}

export const sourceTimeOf = (clip: { in: number; speed: number; start: number }, t: number): number =>
  clip.in + (t - clip.start) * clip.speed

export interface VisualLayer {
  clip: Clip
  trackId: string
  local: number
  sourceTime: number
  tail: boolean
  transition?: { type: string; p: number }
}

/**
 * Ventana de una transición respecto al corte: `pre` segundos antes del inicio del clip entrante y `post` después.
 * En un clip de video `pre` no puede pasar de lo que haya de material antes del punto de entrada.
 */
export function transitionWindow(clip: Clip): { pre: number; post: number } {
  const trans = (clip as VideoClip).transitionIn
  if (!trans || !(trans.duration > 0)) return { pre: 0, post: 0 }
  let pre = trans.anchor === 'end' ? trans.duration : trans.anchor === 'center' ? trans.duration / 2 : 0
  if (clip.type === 'video') pre = Math.min(pre, Math.max(0, clip.in / Math.max(1e-6, clip.speed)))
  return { pre, post: trans.duration - pre }
}

/** Capas visibles en un instante, de abajo hacia arriba. */
export function layersAt(p: Project, t: number): VisualLayer[] {
  const out: VisualLayer[] = []
  for (const track of p.tracks) {
    if (track.hidden || track.kind === 'audio') continue
    for (const clip of track.clips) {
      if (clip.disabled) continue
      const trans = (clip as VideoClip).transitionIn
      const win = transitionWindow(clip)
      const end = clipEnd(clip)
      // Con la transición anclada al corte, el clip entrante aparece antes de su inicio.
      if (t >= end || t < clip.start - (trans ? win.pre : 0)) continue
      if (t < clip.start && !(trans && win.pre > 0 && (clip.type === 'video' || clip.type === 'image'))) continue
      const local = t - clip.start
      const media = clip as VideoClip
      const sourceTime = clip.type === 'video' ? sourceTimeOf(media, t) : local
      if (trans && local < win.post) {
        // El clip saliente sigue corriendo debajo durante la transición.
        const prev = track.clips.find((c) => c !== clip && Math.abs(clipEnd(c) - clip.start) < 0.05)
        if (prev && (prev.type === 'video' || prev.type === 'image') && local >= 0) {
          const prevLocal = prev.duration + local
          out.push({
            clip: prev, trackId: track.id, local: prevLocal, tail: true,
            sourceTime: prev.type === 'video' ? prev.in + prevLocal * prev.speed : prevLocal
          })
        }
        out.push({ clip, trackId: track.id, local, sourceTime, tail: false, transition: { type: trans.type, p: ease('easeInOut', (local + win.pre) / trans.duration) } })
      } else {
        out.push({ clip, trackId: track.id, local, sourceTime, tail: false })
      }
    }
  }
  return out
}

export function fadeAlpha(clip: { duration: number; fadeIn?: number; fadeOut?: number }, local: number): number {
  let a = 1
  if (clip.fadeIn && local < clip.fadeIn) a = Math.min(a, local / clip.fadeIn)
  if (clip.fadeOut && local > clip.duration - clip.fadeOut) a = Math.min(a, (clip.duration - local) / clip.fadeOut)
  return Math.max(0, Math.min(1, a))
}

export function kenBurnsAt(clip: ImageClip, local: number): { scale: number; x: number; y: number } {
  const kb = clip.kenBurns
  if (!kb) return { scale: 1, x: 0, y: 0 }
  const p = ease('linear', local / Math.max(0.001, clip.duration))
  return { scale: kb.fromScale + (kb.toScale - kb.fromScale) * p, x: kb.fromX + (kb.toX - kb.fromX) * p, y: kb.fromY + (kb.toY - kb.fromY) * p }
}

export function reframeAt(clip: VideoClip, sourceTime: number): { cx: number; cy: number; zoom: number } | null {
  const samples = clip.reframe?.samples
  if (!samples?.length) return null
  if (sourceTime <= samples[0].t) return samples[0]
  const last = samples[samples.length - 1]
  if (sourceTime >= last.t) return last
  let lo = 0
  let hi = samples.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (samples[mid].t <= sourceTime) lo = mid
    else hi = mid
  }
  const a = samples[lo]
  const b = samples[hi]
  const p = (sourceTime - a.t) / Math.max(1e-4, b.t - a.t)
  return { cx: a.cx + (b.cx - a.cx) * p, cy: a.cy + (b.cy - a.cy) * p, zoom: a.zoom + (b.zoom - a.zoom) * p }
}

/** Volumen efectivo de un clip con audio en un instante local. */
export function volumeAt(clip: { duration: number; volume: number; audioFadeIn?: number; audioFadeOut?: number; duck?: { start: number; end: number; level: number }[] }, local: number): number {
  let v = clip.volume
  if (clip.audioFadeIn && local < clip.audioFadeIn) v *= local / clip.audioFadeIn
  if (clip.audioFadeOut && local > clip.duration - clip.audioFadeOut) v *= Math.max(0, (clip.duration - local) / clip.audioFadeOut)
  for (const d of clip.duck ?? []) {
    const ramp = 0.25
    if (local >= d.start - ramp && local <= d.end + ramp) {
      const edge = Math.min((local - (d.start - ramp)) / ramp, ((d.end + ramp) - local) / ramp, 1)
      v *= 1 + (d.level - 1) * Math.max(0, edge)
    }
  }
  return Math.max(0, Math.min(2, v))
}

export interface CaptionPage { words: CaptionWord[]; s: number; e: number }

/** Agrupa palabras en bloques de lectura según el estilo. */
export function paginateCaptions(words: CaptionWord[], style: CaptionStyle): CaptionPage[] {
  const pages: CaptionPage[] = []
  let current: CaptionWord[] = []
  let chars = 0
  const flush = () => {
    if (!current.length) return
    pages.push({ words: current, s: current[0].s, e: current[current.length - 1].e })
    current = []
    chars = 0
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    const gap = current.length ? w.s - current[current.length - 1].e : 0
    if (current.length && (current.length >= style.maxWords || chars + w.text.length > style.maxChars || gap > 0.6)) flush()
    current.push(w)
    chars += w.text.length + 1
    if (/[.!?…]$/.test(w.text)) flush()
  }
  flush()
  // Cada bloque permanece hasta que empieza el siguiente si la pausa es corta.
  for (let i = 0; i < pages.length - 1; i++) {
    const gap = pages[i + 1].s - pages[i].e
    if (gap > 0 && gap < 0.5) pages[i].e = pages[i + 1].s
  }
  return pages
}

/** Transcripción del corte actual: palabras de origen llevadas a tiempo de timeline. */
export function timelineWords(p: Project, transcripts: Record<string, TranscriptWord[]>, trackFilter?: (kind: string) => boolean): { w: string; s: number; e: number; clipId: string; assetId: string }[] {
  const out: { w: string; s: number; e: number; clipId: string; assetId: string }[] = []
  for (const track of p.tracks) {
    if (track.muted || track.kind === 'text') continue
    if (trackFilter && !trackFilter(track.kind)) continue
    for (const clip of track.clips) {
      if (clip.type !== 'video' && clip.type !== 'audio') continue
      if (clip.volume <= 0 || clip.disabled) continue
      const words = transcripts[clip.assetId]
      if (!words) continue
      const srcEnd = clip.in + clip.duration * clip.speed
      for (const w of words) {
        const mid = (w.s + w.e) / 2
        if (mid < clip.in || mid >= srcEnd) continue
        out.push({
          w: w.w,
          s: clip.start + (Math.max(w.s, clip.in) - clip.in) / clip.speed,
          e: clip.start + (Math.min(w.e, srcEnd) - clip.in) / clip.speed,
          clipId: clip.id,
          assetId: clip.assetId
        })
      }
    }
  }
  return out.sort((a, b) => a.s - b.s)
}

/** Une rangos solapados o casi contiguos. */
export function mergeRanges(ranges: { s: number; e: number }[], gap = 0): { s: number; e: number }[] {
  const sorted = ranges.filter((r) => r.e > r.s).sort((a, b) => a.s - b.s)
  const out: { s: number; e: number }[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.s <= last.e + gap) last.e = Math.max(last.e, r.e)
    else out.push({ ...r })
  }
  return out
}

export const findClip = (p: Project, id: string): { clip: Clip; trackIndex: number } | null => {
  for (let i = 0; i < p.tracks.length; i++) {
    const clip = p.tracks[i].clips.find((c) => c.id === id)
    if (clip) return { clip, trackIndex: i }
  }
  return null
}

/** La pista principal es la primera pista de video, la de más abajo. */
export const mainTrack = (p: Project) => p.tracks.find((t) => t.kind === 'video')

/** Bordes de todos los clips: sirven para saltar entre puntos de edición. */
export function editPoints(p: Project): number[] {
  const points = new Set<number>([0])
  for (const t of p.tracks) if (!t.hidden) for (const c of t.clips) { points.add(+c.start.toFixed(4)); points.add(+clipEnd(c).toFixed(4)) }
  return [...points].sort((a, b) => a - b)
}

export const captionClips = (p: Project): CaptionClip[] =>
  p.tracks.flatMap((t) => t.clips.filter((c): c is CaptionClip => c.type === 'captions'))

/**
 * El modelo de voz suele estirar las palabras sobre las pausas. El nivel de audio es más
 * preciso, así que los bordes de cada palabra se ajustan a los silencios detectados.
 */
export function refineWords(words: TranscriptWord[], silences: { s: number; e: number }[]): TranscriptWord[] {
  return words.map((word) => {
    let { s, e } = word
    for (const sil of silences) {
      if (sil.e <= s || sil.s >= e) continue
      if (sil.s <= s && sil.e >= e) return word // cae entera en silencio: se conserva como vino
      if (sil.s <= s) s = sil.e
      else if (sil.e >= e) e = sil.s
    }
    return { w: word.w, s: +s.toFixed(3), e: +e.toFixed(3) }
  })
}
