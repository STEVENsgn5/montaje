// Operaciones de edición. Son las mismas para la interfaz, los agentes y el servidor MCP.
// Cada una recibe un borrador de immer y lo modifica; lanzan errores legibles para Claude.
import { DEFAULT_TEXT_STYLE, DEFAULT_TRANSFORM, CAPTION_PRESETS, NEUTRAL_COLOR, findFormat } from './presets'
import { clipEnd, findClip, mergeRanges } from './timeline'
import type {
  AudioClip, CaptionClip, CaptionStyle, CaptionWord, Clip, Format, ImageClip, Keyframe, Mask, Project, Reframe, TextClip, TextStyle, Track, Transform, VideoClip
} from './types'

/** Dónde quedó un clip añadido: si la pista pedida estaba ocupada, no es la misma. */
export interface Placement { clipId: string; trackId: string; trackName: string; requestedTrackId?: string; requestedTrackName?: string }

export interface OpContext { id: () => string; author: string; placed?: Placement[] }
type Op = (p: Project, a: any, ctx: OpContext) => void

const EPS = 1 / 240

function requireClip(p: Project, id: string): Clip {
  const found = findClip(p, id)
  if (!found) throw new Error(`No existe el clip ${id}`)
  return found.clip
}

function requireTrack(p: Project, id: string): Track {
  const t = p.tracks.find((x) => x.id === id || x.name.toLowerCase() === String(id).toLowerCase())
  if (!t) throw new Error(`No existe la pista ${id}. Pistas: ${p.tracks.map((x) => `${x.id} (${x.name})`).join(', ')}`)
  return t
}

function requireAsset(p: Project, id: string) {
  const a = p.assets.find((x) => x.id === id)
  if (!a) throw new Error(`No existe el medio ${id}`)
  return a
}

function isVisual(c: Clip): c is VideoClip | ImageClip { return c.type === 'video' || c.type === 'image' }

function shiftClipStart(c: Clip, delta: number) {
  // Recorta `delta` segundos del inicio manteniendo sincronía con el origen.
  if (c.type === 'video' || c.type === 'audio') c.in += delta * c.speed
  if (isVisual(c) && c.transform.keyframes) {
    c.transform.keyframes = c.transform.keyframes.map((k) => ({ ...k, t: k.t - delta })).filter((k) => k.t >= -EPS)
  }
  if (isVisual(c) && c.colorKeyframes) {
    c.colorKeyframes = c.colorKeyframes.map((k) => ({ ...k, t: k.t - delta }))
    // conserva el valor vigente al nuevo inicio como primer fotograma
  }
  if ((c.type === 'video' || c.type === 'audio') && c.duck) {
    c.duck = c.duck.map((d) => ({ ...d, start: d.start - delta, end: d.end - delta })).filter((d) => d.end > 0)
  }
  if (c.type === 'captions') {
    c.words = c.words.map((w) => ({ ...w, s: w.s - delta, e: w.e - delta })).filter((w) => w.e > 0)
  }
  c.start += delta
  c.duration -= delta
}

function cloneForSplit(c: Clip, ctx: OpContext): Clip {
  const copy: Clip = JSON.parse(JSON.stringify(c))
  copy.id = ctx.id()
  return copy
}

function splitAt(track: Track, c: Clip, t: number, ctx: OpContext): Clip | null {
  if (t <= c.start + EPS || t >= clipEnd(c) - EPS) return null
  const right = cloneForSplit(c, ctx)
  const leftDuration = t - c.start
  shiftClipStart(right, leftDuration)
  c.duration = leftDuration
  if (isVisual(c)) {
    if (c.fadeOut) delete c.fadeOut
    if (c.transform.keyframes) c.transform.keyframes = c.transform.keyframes.filter((k) => k.t <= leftDuration + EPS)
  }
  if (isVisual(right)) {
    delete right.transitionIn
    delete right.fadeIn
  }
  if (c.type === 'captions') c.words = c.words.filter((w) => w.s < leftDuration)
  track.clips.push(right)
  track.clips.sort((a, b) => a.start - b.start)
  return right
}

/** Quita un rango del timeline y cierra el hueco en todas las pistas no bloqueadas. */
export function rippleRemove(p: Project, a: number, b: number, ctx: OpContext) {
  const span = b - a
  if (span <= EPS) return
  for (const track of p.tracks) {
    if (track.locked) continue
    const next: Clip[] = []
    for (const c of track.clips) {
      const end = clipEnd(c)
      if (end <= a + EPS) { next.push(c); continue }
      if (c.start >= b - EPS) { c.start -= span; next.push(c); continue }
      if (c.type === 'captions') {
        const newStart = Math.min(c.start, a)
        const newEnd = end <= b ? a : end - span
        const words: CaptionWord[] = []
        for (const w of c.words) {
          const s = w.s + c.start
          const e = w.e + c.start
          const mid = (s + e) / 2
          if (mid >= a && mid < b) continue
          const shift = s >= b ? span : 0
          words.push({ ...w, s: s - shift - newStart, e: e - shift - newStart })
        }
        c.words = words
        c.start = newStart
        c.duration = newEnd - newStart
        if (c.duration > EPS && words.length) next.push(c)
        continue
      }
      if (c.start >= a - EPS && end <= b + EPS) continue // queda dentro del rango
      if (c.start < a && end > b) {
        const right = cloneForSplit(c, ctx)
        shiftClipStart(right, b - c.start)
        right.start = a
        if (isVisual(right)) { delete right.transitionIn; delete right.fadeIn }
        c.duration = a - c.start
        if (isVisual(c) && c.fadeOut) delete c.fadeOut
        next.push(c, right)
        continue
      }
      if (c.start < a) { c.duration = a - c.start; next.push(c); continue }
      shiftClipStart(c, b - c.start)
      c.start = a
      next.push(c)
    }
    track.clips = next.sort((x, y) => x.start - y.start)
  }
}

function newVideoClip(p: Project, assetId: string, start: number, inPoint: number, duration: number, ctx: OpContext): VideoClip {
  return {
    id: ctx.id(), type: 'video', assetId, start, duration, in: inPoint, speed: 1, volume: 1,
    transform: { ...DEFAULT_TRANSFORM }, author: ctx.author, label: requireAsset(p, assetId).name
  }
}

function firstTrack(p: Project, kind: Track['kind'], ctx: OpContext, name?: string): Track {
  let t = p.tracks.find((x) => x.kind === kind && !x.locked)
  if (!t) {
    t = { id: ctx.id(), kind, name: name ?? (kind === 'audio' ? 'Audio' : kind === 'text' ? 'Texto' : 'Video'), clips: [] }
    p.tracks.push(t)
  }
  return t
}

function freeSpace(track: Track, start: number, duration: number, ignore?: string): boolean {
  return !track.clips.some((c) => c.id !== ignore && start < clipEnd(c) - EPS && start + duration > c.start + EPS)
}

export function createTracks(ctx: OpContext): Track[] {
  return [
    { id: ctx.id(), kind: 'video', name: 'Principal', clips: [] },
    { id: ctx.id(), kind: 'video', name: 'Superposición', clips: [] },
    { id: ctx.id(), kind: 'text', name: 'Texto', clips: [] },
    { id: ctx.id(), kind: 'text', name: 'Subtítulos', clips: [] },
    { id: ctx.id(), kind: 'audio', name: 'Música', clips: [] }
  ]
}

export const ops: Record<string, Op> = {
  rename_project(p, a) { p.name = String(a.name).trim() || p.name },

  set_recipe(p, a) { Object.assign(p.recipe, a) },

  set_format(p, a) {
    const f: Format = a.custom ?? findFormat(a.formatId)
    p.format = f
    p.recipe.formatId = f.id
  },

  add_track(p, a, ctx) {
    const t: Track = { id: ctx.id(), kind: a.kind, name: a.name ?? (a.kind === 'audio' ? 'Audio' : a.kind === 'text' ? 'Texto' : 'Video'), clips: [] }
    p.tracks.splice(a.index ?? p.tracks.length, 0, t)
  },

  update_track(p, a) {
    const t = requireTrack(p, a.trackId)
    for (const key of ['name', 'muted', 'hidden', 'locked'] as const) if (a[key] !== undefined) (t as any)[key] = a[key]
  },

  delete_track(p, a) {
    const t = requireTrack(p, a.trackId)
    p.tracks = p.tracks.filter((x) => x.id !== t.id)
  },

  add_clip(p, a, ctx) {
    const asset = requireAsset(p, a.assetId)
    const inPoint = a.in ?? 0
    const duration = a.duration ?? (asset.kind === 'image' ? 4 : Math.max(0.1, asset.duration - inPoint))
    if (asset.kind !== 'image' && inPoint >= asset.duration) throw new Error(`El punto de entrada ${inPoint}s supera la duración del medio (${asset.duration.toFixed(2)}s)`)
    const kind = asset.kind === 'audio' ? 'audio' : 'video'
    let track = a.trackId ? requireTrack(p, a.trackId) : firstTrack(p, kind, ctx)
    const requested = { id: track.id, name: track.name }
    let start: number = a.start ?? track.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0)
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0) throw new Error(`start debe ser >= 0 (recibido ${start})`)
    if (typeof inPoint !== 'number' || !Number.isFinite(inPoint) || inPoint < 0) throw new Error(`in debe ser >= 0 (recibido ${inPoint})`)
    if (!Number.isFinite(duration) || duration <= 0) throw new Error(`duration debe ser > 0 (recibido ${duration})`)
    if (track.kind !== kind) throw new Error(`La pista ${track.name} no admite ${asset.kind}`)
    if (!freeSpace(track, start, duration)) {
      // Busca una pista libre del mismo tipo antes de crear otra.
      const other = p.tracks.find((t) => t.kind === kind && !t.locked && freeSpace(t, start, duration))
      if (other) track = other
      else {
        track = { id: ctx.id(), kind, name: `${kind === 'audio' ? 'Audio' : 'Video'} ${p.tracks.length + 1}`, clips: [] }
        p.tracks.push(track)
      }
    }
    start = Math.max(0, start)
    let clip: Clip
    if (asset.kind === 'video') {
      clip = { ...newVideoClip(p, asset.id, start, inPoint, duration, ctx), ...(a.volume !== undefined ? { volume: a.volume } : {}) }
    } else if (asset.kind === 'image') {
      clip = { id: ctx.id(), type: 'image', assetId: asset.id, start, duration, transform: { ...DEFAULT_TRANSFORM }, author: ctx.author, label: asset.name } satisfies ImageClip
    } else {
      clip = { id: ctx.id(), type: 'audio', assetId: asset.id, start, duration, in: inPoint, speed: 1, volume: a.volume ?? 1, author: ctx.author, label: asset.name } satisfies AudioClip
    }
    track.clips.push(clip)
    track.clips.sort((x, y) => x.start - y.start)
    ctxLast.id = clip.id
    ctx.placed?.push({
      clipId: clip.id, trackId: track.id, trackName: track.name,
      ...(track.id !== requested.id ? { requestedTrackId: requested.id, requestedTrackName: requested.name } : {})
    })
  },

  move_clip(p, a) {
    const found = findClip(p, a.clipId)
    if (!found) throw new Error(`No existe el clip ${a.clipId}`)
    const from = p.tracks[found.trackIndex]
    const to = a.trackId ? requireTrack(p, a.trackId) : from
    const clip = found.clip
    const allowed = clip.type === 'audio' ? 'audio' : clip.type === 'text' || clip.type === 'captions' ? 'text' : 'video'
    if (to.kind !== allowed) throw new Error(`La pista ${to.name} no admite clips de tipo ${clip.type}`)
    const start = Math.max(0, a.start ?? clip.start)
    if (!freeSpace(to, start, clip.duration, clip.id)) throw new Error(`Se solapa con otro clip en ${to.name} a los ${start.toFixed(2)}s`)
    clip.start = start
    if (to !== from) {
      from.clips = from.clips.filter((c) => c.id !== clip.id)
      to.clips.push(clip)
    }
    to.clips.sort((x, y) => x.start - y.start)
  },

  trim_clip(p, a) {
    const clip = requireClip(p, a.clipId)
    const newStart: number = a.start ?? clip.start
    const newEnd: number = a.end ?? clipEnd(clip)
    if (newEnd - newStart < EPS * 4) throw new Error('El clip quedaría sin duración')
    if (clip.type === 'video' || clip.type === 'audio') {
      const asset = requireAsset(p, clip.assetId)
      const maxBack = clip.in / clip.speed
      if (newStart < clip.start - maxBack - EPS) throw new Error(`Solo hay ${maxBack.toFixed(2)}s de material antes de este clip`)
      const srcEnd = clip.in + (newEnd - clip.start) * clip.speed
      if (srcEnd > asset.duration + 0.05) throw new Error(`Solo hay material hasta ${(clip.start + (asset.duration - clip.in) / clip.speed).toFixed(2)}s en el timeline`)
    }
    shiftClipStart(clip, newStart - clip.start)
    clip.duration = newEnd - newStart
  },

  split_clip(p, a, ctx) {
    const targets = a.clipId ? [requireClip(p, a.clipId).id] : null
    let count = 0
    for (const track of p.tracks) {
      if (track.locked) continue
      for (const c of [...track.clips]) {
        if (targets && !targets.includes(c.id)) continue
        if (splitAt(track, c, a.time, ctx)) count++
      }
    }
    if (!count) throw new Error(`No hay ningún clip para dividir a los ${a.time}s`)
  },

  delete_clips(p, a, ctx) {
    const ids: string[] = a.clipIds
    const ranges: { s: number; e: number }[] = []
    for (const track of p.tracks) {
      for (const c of track.clips) if (ids.includes(c.id)) ranges.push({ s: c.start, e: clipEnd(c) })
      track.clips = track.clips.filter((c) => !ids.includes(c.id))
    }
    if (a.ripple) {
      const merged = mergeRanges(ranges)
      for (let i = merged.length - 1; i >= 0; i--) rippleRemove(p, merged[i].s, merged[i].e, ctx)
    }
  },

  remove_ranges(p, a, ctx) {
    const merged = mergeRanges(a.ranges as { s: number; e: number }[], 0.01)
    for (let i = merged.length - 1; i >= 0; i--) rippleRemove(p, merged[i].s, merged[i].e, ctx)
  },

  assemble_sequence(p, a, ctx) {
    const track = a.trackId ? requireTrack(p, a.trackId) : p.tracks.find((t) => t.kind === 'video') ?? firstTrack(p, 'video', ctx)
    if (a.replace !== false) track.clips = []
    let t: number = a.start ?? (a.replace === false ? track.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0) : 0)
    for (const r of a.ranges as { assetId: string; in: number; out: number; label?: string }[]) {
      const asset = requireAsset(p, r.assetId)
      const out = Math.min(r.out, asset.duration)
      if (out - r.in < 0.02) continue
      const clip = newVideoClip(p, r.assetId, t, r.in, out - r.in, ctx)
      if (r.label) clip.label = r.label
      track.clips.push(clip)
      t += out - r.in
    }
    track.clips.sort((x, y) => x.start - y.start)
  },

  update_clip(p, a) {
    const clip = requireClip(p, a.clipId) as any
    for (const [k, v] of Object.entries(a.patch ?? {})) {
      if (v === null) delete clip[k]
      else clip[k] = v
    }
  },

  set_transform(p, a) {
    const clip = requireClip(p, a.clipId)
    if (!isVisual(clip)) throw new Error('Este clip no tiene transformación')
    const t: Transform = clip.transform
    for (const key of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) {
      if (a[key] === undefined) continue
      if (typeof a[key] !== 'number' || !Number.isFinite(a[key])) throw new Error(`${key} debe ser un número`)
    }
    for (const key of ['x', 'y', 'scale', 'rotation', 'opacity', 'fit'] as const) if (a[key] !== undefined) (t as any)[key] = a[key]
    if (a.keyframes !== undefined) {
      if (a.keyframes === null) delete t.keyframes
      else {
        if (!Array.isArray(a.keyframes)) throw new Error('keyframes debe ser una lista')
        for (const k of a.keyframes) {
          if (!k || typeof k !== 'object' || typeof k.t !== 'number' || !Number.isFinite(k.t) || k.t < 0) throw new Error('Cada keyframe necesita t >= 0 (segundos desde el inicio del clip); no se admiten null')
          for (const key of ['x', 'y', 'scale', 'rotation', 'opacity']) if (k[key] !== undefined && (typeof k[key] !== 'number' || !Number.isFinite(k[key]))) throw new Error(`keyframe.${key} debe ser un número`)
        }
        t.keyframes = a.keyframes as Keyframe[]
      }
    }
    if (a.fadeIn !== undefined) clip.fadeIn = a.fadeIn
    if (a.fadeOut !== undefined) clip.fadeOut = a.fadeOut
  },

  add_zoom(p, a) {
    // Acercamiento suave (o de golpe) en un tramo; conserva el resto de la animación.
    const clip = requireClip(p, a.clipId)
    if (!isVisual(clip)) throw new Error('Solo se puede hacer zoom a video o imagen')
    const s = a.start - clip.start
    const e = a.end - clip.start
    if (e <= s || s < -EPS || e > clip.duration + EPS) throw new Error(`El tramo debe estar dentro del clip (${clip.start.toFixed(2)}–${clipEnd(clip).toFixed(2)}s)`)
    const base = clip.transform.scale
    const amount: number = a.amount ?? 1.15
    const ramp = Math.min(a.ramp ?? 0.4, (e - s) / 2)
    const ease = a.style === 'punch' ? 'spring' : 'easeInOut'
    const rampIn = a.style === 'punch' ? Math.min(0.15, ramp) : ramp
    const keys = (clip.transform.keyframes ?? []).filter((k) => k.t < s - EPS || k.t > e + EPS)
    const target: Keyframe = { t: s + rampIn, scale: base * amount, ease }
    if (a.x !== undefined) target.x = a.x
    if (a.y !== undefined) target.y = a.y
    const startKey: Keyframe = { t: s, scale: base }
    const hold: Keyframe = { t: e - ramp, scale: base * amount }
    const endKey: Keyframe = { t: e, scale: base, ease: 'easeInOut' }
    if (a.x !== undefined) { startKey.x = clip.transform.x; hold.x = a.x; endKey.x = clip.transform.x }
    if (a.y !== undefined) { startKey.y = clip.transform.y; hold.y = a.y; endKey.y = clip.transform.y }
    clip.transform.keyframes = [...keys, startKey, target, hold, ...(a.hold ? [] : [endKey])].sort((x, y) => x.t - y.t)
  },

  set_reframe(p, a) {
    const clip = requireClip(p, a.clipId)
    if (clip.type !== 'video') throw new Error('El seguimiento solo aplica a video')
    if (a.reframe) clip.reframe = a.reframe as Reframe
    else delete clip.reframe
  },

  set_mask(p, a) {
    const clip = requireClip(p, a.clipId)
    if (!isVisual(clip)) throw new Error('Solo se puede enmascarar video o imagen')
    if (a.mask) clip.mask = a.mask as Mask
    else delete clip.mask
  },

  set_color(p, a) {
    const clip = requireClip(p, a.clipId)
    if (!isVisual(clip)) throw new Error('Solo se puede corregir color en video o imagen')
    const c = { ...NEUTRAL_COLOR, ...clip.color }
    const ranges: Record<string, [number, number]> = {
      brightness: [0, 4], contrast: [0, 3], saturation: [0, 3], temperature: [-1, 1], vignette: [0, 1], exposure: [-4, 4], highlights: [-1, 1], shadows: [-1, 1]
    }
    for (const key of Object.keys(ranges) as (keyof typeof ranges)[]) {
      if (a[key] === undefined) continue
      const v = Number(a[key])
      if (!Number.isFinite(v)) throw new Error(`${String(key)} debe ser un número`)
      const [lo, hi] = ranges[key]
      if (v < lo || v > hi) throw new Error(`${String(key)} debe estar entre ${lo} y ${hi} (recibido ${v})`)
      ;(c as any)[key] = v
    }
    clip.color = c
    if (a.keyframes !== undefined) {
      if (a.keyframes === null || (Array.isArray(a.keyframes) && !a.keyframes.length)) delete clip.colorKeyframes
      else {
        if (!Array.isArray(a.keyframes)) throw new Error('keyframes debe ser una lista de {t, exposure?, highlights?, shadows?, ...}')
        for (const k of a.keyframes) {
          if (!k || typeof k.t !== 'number' || !Number.isFinite(k.t) || k.t < 0) throw new Error('Cada fotograma clave de color necesita t >= 0 (segundos desde el inicio del clip)')
          for (const key of Object.keys(ranges)) {
            if (k[key] === undefined) continue
            const [lo, hi] = ranges[key]
            if (typeof k[key] !== 'number' || k[key] < lo || k[key] > hi) throw new Error(`keyframe.${key} debe estar entre ${lo} y ${hi}`)
          }
        }
        clip.colorKeyframes = [...a.keyframes].sort((x: any, y: any) => x.t - y.t)
      }
    }
  },

  set_speed(p, a) {
    const clip = requireClip(p, a.clipId)
    if (clip.type !== 'video' && clip.type !== 'audio') throw new Error('Solo video y audio tienen velocidad')
    const speed: number = a.speed
    if (speed < 0.1 || speed > 8) throw new Error('La velocidad debe estar entre 0.1 y 8')
    clip.duration = (clip.duration * clip.speed) / speed
    clip.speed = speed
  },

  set_audio(p, a) {
    const clip = requireClip(p, a.clipId)
    if (clip.type !== 'video' && clip.type !== 'audio') throw new Error('Este clip no tiene audio')
    if (a.volume !== undefined && (typeof a.volume !== 'number' || !Number.isFinite(a.volume) || a.volume < 0 || a.volume > 4)) throw new Error('volume debe estar entre 0 y 4 (1 = original)')
    for (const key of ['audioFadeIn', 'audioFadeOut'] as const) {
      if (a[key] === undefined) continue
      if (typeof a[key] !== 'number' || !Number.isFinite(a[key]) || a[key] < 0) throw new Error(`${key} debe ser >= 0 (segundos)`)
      if (a[key] > clip.duration) throw new Error(`${key} (${a[key]} s) no puede superar la duración del clip (${clip.duration.toFixed(2)} s)`)
    }
    for (const key of ['volume', 'audioFadeIn', 'audioFadeOut', 'duck'] as const) if (a[key] !== undefined) (clip as any)[key] = a[key]
  },

  add_transition(p, a) {
    const clip = requireClip(p, a.clipId)
    if (!isVisual(clip)) throw new Error('Las transiciones aplican a video o imagen')
    if (a.type === 'none') { delete clip.transitionIn; return }
    if (!['fade', 'slide_left', 'slide_up', 'zoom', 'wipe'].includes(a.type)) throw new Error(`Transición desconocida: ${a.type}. Opciones: fade, slide_left, slide_up, zoom, wipe, none`)
    const duration = a.duration ?? 0.4
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > Math.max(0.05, clip.duration)) throw new Error('La duración de la transición debe ser > 0 y no superar la del clip')
    const anchor = a.anchor ?? 'start'
    if (!['start', 'center', 'end'].includes(anchor)) throw new Error('anchor debe ser start, center o end')
    clip.transitionIn = anchor === 'start' ? { type: a.type, duration } : { type: a.type, duration, anchor }
  },

  add_text(p, a, ctx) {
    const track = a.trackId ? requireTrack(p, a.trackId) : p.tracks.find((t) => t.kind === 'text' && t.name !== 'Subtítulos' && freeSpace(t, a.start, a.duration)) ?? (() => {
      const t: Track = { id: ctx.id(), kind: 'text', name: 'Texto', clips: [] }
      p.tracks.push(t)
      return t
    })()
    if (track.kind !== 'text') throw new Error(`La pista ${track.name} no admite texto`)
    const clip: TextClip = {
      id: ctx.id(), type: 'text', start: a.start, duration: a.duration, text: a.text, author: ctx.author, label: a.text.slice(0, 32),
      style: { ...DEFAULT_TEXT_STYLE, ...(a.style as Partial<TextStyle>) }
    }
    track.clips.push(clip)
    track.clips.sort((x, y) => x.start - y.start)
    ctxLast.id = clip.id
  },

  edit_text(p, a) {
    const clip = requireClip(p, a.clipId)
    if (clip.type !== 'text') throw new Error('Este clip no es de texto')
    if (a.text !== undefined) { clip.text = a.text; clip.label = a.text.slice(0, 32) }
    if (a.style) clip.style = { ...clip.style, ...a.style }
    if (a.start !== undefined) clip.start = a.start
    if (a.duration !== undefined) clip.duration = a.duration
  },

  set_captions(p, a, ctx) {
    // Reemplaza los subtítulos con palabras en tiempo de timeline.
    let track = p.tracks.find((t) => t.kind === 'text' && t.name === 'Subtítulos')
    if (!track) {
      track = { id: ctx.id(), kind: 'text', name: 'Subtítulos', clips: [] }
      p.tracks.push(track)
    }
    const previous = track.clips.find((c) => c.type === 'captions') as CaptionClip | undefined
    const words = a.words as { text: string; s: number; e: number }[]
    track.clips = track.clips.filter((c) => c.type !== 'captions')
    if (!words.length) return
    const start = words[0].s
    const end = words[words.length - 1].e
    const style: CaptionStyle = { ...(a.preset ? CAPTION_PRESETS[a.preset] : previous?.style ?? CAPTION_PRESETS.impacto), ...(a.style ?? {}) }
    track.clips.push({
      id: ctx.id(), type: 'captions', start, duration: end - start + 0.05, style, author: ctx.author, label: 'Subtítulos',
      words: words.map((w) => ({ text: w.text, s: w.s - start, e: w.e - start }))
    })
  },

  set_caption_style(p, a) {
    const clips = p.tracks.flatMap((t) => t.clips).filter((c): c is CaptionClip => c.type === 'captions')
    if (!clips.length) throw new Error('Aún no hay subtítulos')
    for (const c of clips) c.style = { ...(a.preset ? CAPTION_PRESETS[a.preset] : c.style), ...(a.style ?? {}) }
  },

  replace_caption_text(p, a) {
    const clips = p.tracks.flatMap((t) => t.clips).filter((c): c is CaptionClip => c.type === 'captions')
    let n = 0
    for (const c of clips) for (const w of c.words) if (w.text.toLowerCase().replace(/[.,!?…]/g, '') === String(a.find).toLowerCase()) { w.text = w.text.replace(new RegExp(a.find, 'i'), a.replace); n++ }
    if (!n) throw new Error(`No aparece "${a.find}" en los subtítulos`)
  },

  paste_clips(p, a, ctx) {
    // Pega clips copiados conservando su separación; si su pista está ocupada, busca o crea otra.
    const clips = a.clips as (Clip & { trackId?: string })[]
    if (!clips.length) return
    const first = Math.min(...clips.map((c) => c.start))
    for (const raw of clips) {
      const { trackId: from, ...rest } = JSON.parse(JSON.stringify(raw)) as Clip & { trackId?: string }
      const clip = rest as Clip
      if ((clip.type === 'video' || clip.type === 'audio' || clip.type === 'image') && !p.assets.some((x) => x.id === (clip as VideoClip).assetId)) {
        throw new Error('El clip copiado usa un medio que no está en este proyecto')
      }
      clip.id = ctx.id()
      clip.start = Math.max(0, a.start + (raw.start - first))
      clip.author = ctx.author
      const kind: Track['kind'] = clip.type === 'audio' ? 'audio' : clip.type === 'text' || clip.type === 'captions' ? 'text' : 'video'
      let track = p.tracks.find((t) => t.id === from && t.kind === kind && !t.locked && freeSpace(t, clip.start, clip.duration))
        ?? p.tracks.find((t) => t.kind === kind && !t.locked && freeSpace(t, clip.start, clip.duration))
      if (!track) {
        track = { id: ctx.id(), kind, name: kind === 'audio' ? 'Audio' : kind === 'text' ? 'Texto' : 'Video', clips: [] }
        p.tracks.push(track)
      }
      track.clips.push(clip)
      track.clips.sort((x, y) => x.start - y.start)
      ctxLast.id = clip.id
    }
  },

  set_animation(p, a) {
    p.animation = { formatId: a.formatId, voice: !!a.voice, scenes: p.animation?.scenes ?? [] }
    p.recipe.animFormatId = a.formatId
  },

  upsert_scene(p, a) {
    if (!p.animation) throw new Error('Este proyecto no es un video animado')
    const list = p.animation.scenes
    const i = list.findIndex((s) => s.id === a.scene.id)
    if (i >= 0) list[i] = { ...list[i], ...a.scene, updatedAt: Date.now() }
    else list.splice(Math.max(0, Math.min(a.index ?? list.length, list.length)), 0, { status: 'draft', ...a.scene, updatedAt: Date.now() })
  },

  remove_scene(p, a) {
    if (!p.animation) return
    p.animation.scenes = p.animation.scenes.filter((s) => s.id !== a.sceneId)
  },

  reorder_scenes(p, a) {
    if (!p.animation) return
    const order: string[] = a.order
    const byId = new Map(p.animation.scenes.map((s) => [s.id, s]))
    const unknown = order.filter((id) => !byId.has(id))
    if (unknown.length) throw new Error(`No existen las escenas ${unknown.join(', ')}`)
    p.animation.scenes = [...order.map((id) => byId.get(id)!), ...p.animation.scenes.filter((s) => !order.includes(s.id))]
  },

  assemble_animation(p, _a, ctx) {
    // Arma la pista principal con las escenas en orden y la voz alineada con cada una.
    if (!p.animation) throw new Error('Este proyecto no es un video animado')
    const main = firstTrack(p, 'video', ctx, 'Principal')
    let voice = p.tracks.find((t) => t.kind === 'audio' && t.name === 'Voz')
    if (p.animation.voice && !voice) {
      voice = { id: ctx.id(), kind: 'audio', name: 'Voz', clips: [] }
      p.tracks.push(voice)
    }
    main.clips = []
    if (voice) voice.clips = []
    let t = 0
    for (const scene of p.animation.scenes) {
      const asset = p.assets.find((x) => x.id === scene.assetId)
      if (!asset || scene.status !== 'ready') continue
      main.clips.push({ ...newVideoClip(p, asset.id, t, 0, asset.duration, ctx), label: scene.title })
      const voiceAsset = p.assets.find((x) => x.id === scene.voiceAssetId)
      if (voice && voiceAsset) {
        voice.clips.push({ id: ctx.id(), type: 'audio', assetId: voiceAsset.id, start: t + 0.15, duration: Math.min(voiceAsset.duration, asset.duration - 0.15), in: 0, speed: 1, volume: 1, author: ctx.author, label: `Voz: ${scene.title}` })
      }
      t += asset.duration
    }
  },

  add_asset(p, a) { p.assets.push(a.asset); if (!p.coverAssetId && a.asset.kind !== 'audio') p.coverAssetId = a.asset.id },

  update_asset(p, a) {
    const asset = requireAsset(p, a.assetId)
    Object.assign(asset, a.patch)
  },

  remove_asset(p, a) {
    p.assets = p.assets.filter((x) => x.id !== a.assetId)
    for (const t of p.tracks) t.clips = t.clips.filter((c) => (c as VideoClip).assetId !== a.assetId)
    if (p.coverAssetId === a.assetId) p.coverAssetId = p.assets.find((x) => x.kind !== 'audio')?.id
  },

  add_matte(p, a) { p.mattes = p.mattes.filter((m) => m.id !== a.matte.id); p.mattes.push(a.matte) }
}

/** Devuelve el id del último clip creado por una operación, para informarlo a Claude. */
export const ctxLast: { id?: string } = {}

export function applyOps(p: Project, calls: { op: string; args: any }[], ctx: OpContext) {
  for (const call of calls) {
    const fn = ops[call.op]
    if (!fn) throw new Error(`Operación desconocida: ${call.op}`)
    fn(p, call.args ?? {}, ctx)
  }
}
