// Catálogo de herramientas de edición. El SDK de agentes y el servidor MCP local usan las mismas.
import { app } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_TEXT_STYLE, CAPTION_PRESETS, FILLERS_ES, FORMATS, findFormat } from '@shared/presets'
import { clipEnd, fmtTime, mergeRanges, projectDuration, sourceTimeOf, timelineWords } from '@shared/timeline'
import type { ImageClip, Mask, OpCall, Project, VideoClip } from '@shared/types'
import { exportProject, measureLoudness, renderTimelineSheet } from '../engine'
import { generateImage } from '../generate'
import { formatGuide, getAnimFormat, listAnimFormats, readSceneHtml, renderScenes, writeSceneHtml } from '../animation'
import { addStyleExample, getBrand, getStyle, listBrands, listStyles, saveStyle } from '../library'
import { allTranscripts, analyze, contactSheet, readAssetData, readTranscript } from '../media'
import { computeReframe, generateMatte } from '../native'
import { shortId } from '../paths'
import { apply, checkpoint, getProject, restore, undo } from '../store'

export interface ToolContext {
  projectId: () => string
  author: () => string
  onEdit?: () => void
  propose?: (plan: { title: string; summary: string; steps: string[] }) => Promise<string>
  showMedia?: (caption: string, jpeg: Buffer) => void
}

type Result = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean }

export interface ToolDef {
  name: string
  description: string
  shape: z.ZodRawShape
  readOnly?: boolean
  run: (args: any, ctx: ToolContext) => Promise<Result | string>
}

const n = (v: number) => +v.toFixed(2)
const text = (t: string): Result => ({ content: [{ type: 'text', text: t }] })
const zId = z.string()
const zNum = z.number()

function brief(p: Project): string {
  const clips = p.tracks.reduce((c, t) => c + t.clips.length, 0)
  return `Timeline: ${fmtTime(projectDuration(p))} (${n(projectDuration(p))} s), ${clips} clips.`
}

function edit(ctx: ToolContext, calls: OpCall[], label: string): ReturnType<typeof apply> {
  const res = apply(ctx.projectId(), calls, { author: ctx.author(), label })
  ctx.onEdit?.()
  return res
}

function describeClip(p: Project, c: any, track: string): string {
  const parts = [`${c.id} ${c.type} [${n(c.start)}–${n(clipEnd(c))}] ${track}`]
  if (c.type === 'video' || c.type === 'audio') {
    const a = p.assets.find((x) => x.id === c.assetId)
    parts.push(`medio=${c.assetId}(${a?.name ?? '?'}) origen=${n(c.in)}–${n(c.in + c.duration * c.speed)}`)
    if (c.speed !== 1) parts.push(`vel=${c.speed}`)
    if (c.volume !== 1) parts.push(`vol=${c.volume}`)
    if (c.reframe) parts.push('seguimiento')
  }
  if (c.type === 'image') parts.push(`medio=${c.assetId}`)
  if (c.type === 'text') parts.push(`"${c.text}"`)
  if (c.type === 'captions') parts.push(`${c.words.length} palabras preset=${c.style.preset}`)
  if (c.mask) parts.push(`máscara=${c.mask.type}`)
  if (c.transitionIn) parts.push(`transición=${c.transitionIn.type}`)
  if (c.transform?.keyframes?.length) parts.push(`${c.transform.keyframes.length} keyframes`)
  return parts.join(' ')
}

/** Agrupa palabras en frases para leerlas con pocos tokens. */
function sentences(words: { w: string; s: number; e: number }[]): { s: number; e: number; text: string; from: number; to: number }[] {
  const out: { s: number; e: number; text: string; from: number; to: number }[] = []
  let start = 0
  for (let i = 0; i < words.length; i++) {
    const nextGap = i + 1 < words.length ? words[i + 1].s - words[i].e : 9
    if (/[.!?…]$/.test(words[i].w) || nextGap > 0.7 || i - start > 28) {
      out.push({ s: words[start].s, e: words[i].e, text: words.slice(start, i + 1).map((x) => x.w).join(' '), from: start, to: i })
      start = i + 1
    }
  }
  return out
}

const norm = (w: string) => w.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zñ0-9 ]/g, '')

function getWords(p: Project, scope: string, assetId?: string): { w: string; s: number; e: number }[] {
  if (scope === 'timeline') return timelineWords(p, allTranscripts(p))
  const id = assetId ?? p.assets.find((a) => a.hasAudio)?.id
  if (!id) throw new Error('No hay medios con audio')
  const words = readTranscript(p.id, id)
  if (!words) throw new Error(`El medio ${id} no tiene transcripción. Usa analyze_media.`)
  return words
}

function snapToWords(project: Project, assetId: string, inPoint: number, out: number, pad = 0.05): { in: number; out: number } {
  const words = readTranscript(project.id, assetId)
  if (!words?.length) return { in: inPoint, out }
  let a = inPoint
  let b = out
  const start = words.find((w) => w.e > inPoint)
  if (start && Math.abs(start.s - inPoint) < 0.3) a = Math.max(0, start.s - pad)
  const end = [...words].reverse().find((w) => w.s < out)
  if (end && Math.abs(end.e - out) < 0.3) b = end.e + pad
  return { in: a, out: b }
}

/** Evita fotogramas sueltos de otro plano en los bordes de un corte. */
function snapToScenes(project: Project, assetId: string, inPoint: number, out: number): { in: number; out: number } {
  const scenes = readAssetData(project.id, assetId)?.scenes ?? []
  const fps = project.assets.find((a) => a.id === assetId)?.fps || 30
  let a = inPoint
  let b = out
  for (const cut of scenes) {
    if (cut > inPoint && cut - inPoint < 0.2) a = cut
    if (cut < out && out - cut < 0.2 && cut > a) b = cut - 1 / fps
  }
  return { in: a, out: b }
}

function mainVideoClips(p: Project): VideoClip[] {
  const out: VideoClip[] = []
  for (const t of p.tracks) if (t.kind === 'video') for (const c of t.clips) if (c.type === 'video') out.push(c)
  return out.sort((a, b) => a.start - b.start)
}

const maskFromArgs = (a: any): Mask => ({ type: 'shape', shape: a.shape, x: a.x, y: a.y, w: a.w, h: a.h, feather: a.feather ?? 0.02, invert: a.invert ?? false })

const opSchemas = 'Operaciones: move_clip{clipId,start,trackId?} trim_clip{clipId,start?,end?} split_clip{time,clipId?} delete_clips{clipIds,ripple?} set_transform{clipId,x?,y?,scale?,rotation?,opacity?,fit?,keyframes?,fadeIn?,fadeOut?} add_zoom{clipId,start,end,amount?,style?,x?,y?,hold?} set_color{clipId,brightness?,contrast?,saturation?,temperature?,vignette?,exposure?(estops -4..4),highlights?(-1..1),shadows?(-1..1),keyframes?[{t,exposure?,highlights?,shadows?,...,ease?}]} set_speed{clipId,speed} set_audio{clipId,volume?,audioFadeIn?,audioFadeOut?} add_transition{clipId,type,duration?,anchor?(start|center|end: dónde cae la transición respecto al corte; center para cortes al beat)} add_text{text,start,duration,style?} edit_text{clipId,text?,style?,start?,duration?}'

export const TOOLS: ToolDef[] = [
  {
    name: 'get_overview', readOnly: true,
    description: 'Resumen del proyecto: formato, medios con su estado de análisis, pistas, duración y estilos elegidos. Empieza aquí.',
    shape: {},
    async run(_a, ctx) {
      const p = getProject(ctx.projectId())
      const assets = p.assets.map((a) => {
        const an = a.analysis
        const info = an.status === 'ready' ? `análisis listo: ${an.words ?? 0} palabras, ${an.silences ?? 0} silencios, ${an.scenes ?? 0} escenas${an.error ? ` (${an.error})` : ''}` : `análisis: ${an.status}`
        return `- ${a.id} ${a.kind} "${a.name}" ${a.kind === 'image' ? '' : `${n(a.duration)} s `}${a.width}x${a.height}${a.hasAudio ? ' con audio' : ''}; ${a.kind === 'image' ? 'imagen' : info}`
      })
      const tracks = p.tracks.map((t) => `- ${t.id} ${t.kind} "${t.name}": ${t.clips.length} clips${t.locked ? ' (bloqueada)' : ''}${t.muted ? ' (muda)' : ''}`)
      return `Proyecto "${p.name}" · ${p.format.name} ${p.format.width}x${p.format.height} ${p.format.fps} fps\n${brief(p)}\nEstilo: ${p.recipe.styleId ?? 'ninguno'} · Marca: ${p.recipe.brandId ?? 'ninguna'}\n\nMedios:\n${assets.join('\n') || '(ninguno)'}\n\nPistas (de abajo hacia arriba):\n${tracks.join('\n')}`
    }
  },
  {
    name: 'get_timeline', readOnly: true,
    description: 'Lista los clips del timeline con ids, tiempos y propiedades. Se puede limitar a un rango.',
    shape: { from: zNum.optional(), to: zNum.optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const lines: string[] = []
      for (const t of p.tracks) for (const c of t.clips) {
        if (a.from !== undefined && clipEnd(c) < a.from) continue
        if (a.to !== undefined && c.start > a.to) continue
        lines.push(describeClip(p, c, t.name))
      }
      return `${brief(p)}\n${lines.join('\n') || '(sin clips)'}`
    }
  },
  {
    name: 'analyze_media',
    description: 'Analiza un medio: silencios, escenas y transcripción por palabra, en este Mac y sin costo. Espera hasta terminar. La importación ya lo hace sola.',
    shape: { assetId: zId, force: z.boolean().optional() },
    async run(a, ctx) {
      await analyze(ctx.projectId(), a.assetId, a.force)
      const asset = getProject(ctx.projectId()).assets.find((x) => x.id === a.assetId)!
      const an = asset.analysis
      return `Listo. ${an.words ?? 0} palabras (${an.language ?? 'sin idioma'}), ${an.silences ?? 0} silencios, ${an.scenes ?? 0} cambios de escena.${an.error ? ` Aviso: ${an.error}` : ''}`
    }
  },
  {
    name: 'get_transcript', readOnly: true,
    description: 'Lee la transcripción. scope "source": del medio original, con tiempos de origen. scope "timeline": del corte actual, con tiempos de timeline. Por defecto devuelve frases; words=true da cada palabra con su tiempo.',
    shape: { scope: z.enum(['source', 'timeline']).default('timeline'), assetId: zId.optional(), from: zNum.optional(), to: zNum.optional(), words: z.boolean().optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      let words = getWords(p, a.scope, a.assetId)
      if (a.from !== undefined) words = words.filter((w) => w.e >= a.from)
      if (a.to !== undefined) words = words.filter((w) => w.s <= a.to)
      if (!words.length) return '(sin palabras en ese rango)'
      if (a.words) return words.map((w) => `${n(w.s)} ${w.w}`).join('\n')
      return sentences(words).map((s) => `[${n(s.s)}–${n(s.e)}] ${s.text}`).join('\n')
    }
  },
  {
    name: 'find_in_transcript', readOnly: true,
    description: 'Busca una frase y devuelve dónde aparece, con tiempos exactos. No distingue mayúsculas ni tildes.',
    shape: { query: z.string(), scope: z.enum(['source', 'timeline']).default('timeline'), assetId: zId.optional() },
    async run(a, ctx) {
      const words = getWords(getProject(ctx.projectId()), a.scope, a.assetId)
      const q = norm(a.query).split(/\s+/).filter(Boolean)
      const hits: string[] = []
      for (let i = 0; i + q.length <= words.length; i++) {
        if (q.every((token, k) => norm(words[i + k].w) === token)) {
          const ctxText = words.slice(Math.max(0, i - 4), i + q.length + 4).map((w) => w.w).join(' ')
          hits.push(`[${n(words[i].s)}–${n(words[i + q.length - 1].e)}] …${ctxText}…`)
        }
      }
      return hits.length ? hits.join('\n') : `Sin resultados para "${a.query}".`
    }
  },
  {
    name: 'find_retakes', readOnly: true,
    description: 'Detecta frases muy parecidas y cercanas, candidatas a tomas repetidas. Devuelve candidatos en tiempo de origen; decide tú cuáles lo son.',
    shape: { assetId: zId.optional() },
    async run(a, ctx) {
      const words = getWords(getProject(ctx.projectId()), 'source', a.assetId)
      const list = sentences(words).filter((s) => s.to - s.from >= 3)
      const bags = list.map((s) => new Set(norm(s.text).split(/\s+/)))
      const out: string[] = []
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length && list[j].s - list[i].e < 45; j++) {
          const inter = [...bags[i]].filter((w) => bags[j].has(w)).length
          const score = inter / Math.min(bags[i].size, bags[j].size)
          if (score >= 0.7) out.push(`${Math.round(score * 100)} %\n  A [${n(list[i].s)}–${n(list[i].e)}] ${list[i].text}\n  B [${n(list[j].s)}–${n(list[j].e)}] ${list[j].text}`)
        }
      }
      return out.length ? out.join('\n') : 'No se encontraron tomas repetidas evidentes.'
    }
  },
  {
    name: 'look_at_media', readOnly: true,
    description: 'Muestra fotogramas del medio original en una hoja con sus tiempos. Por defecto reparte 12 a lo largo del medio o rango. Prefiere pocas hojas.',
    shape: { assetId: zId, times: z.array(zNum).max(24).optional(), from: zNum.optional(), to: zNum.optional(), count: zNum.max(24).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const asset = p.assets.find((x) => x.id === a.assetId)
      if (!asset) throw new Error(`No existe el medio ${a.assetId}`)
      if (asset.kind === 'audio') throw new Error('Ese medio es solo audio')
      const from = a.from ?? 0
      const to = a.to ?? Math.max(asset.duration, 0.1)
      const count = a.count ?? 12
      const times = a.times ?? Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.5)) / count)
      const cols = asset.height > asset.width ? 6 : 4
      const jpeg = await contactSheet(asset.path, times, asset.height > asset.width ? 180 : 300, cols)
      return { content: [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: `Fotogramas de ${asset.name} en: ${times.map(n).join(', ')} s` }] }
    }
  },
  {
    name: 'look_at_timeline', readOnly: true,
    description: 'Renderiza el corte actual con todos sus efectos y muestra fotogramas con su tiempo. Úsala para revisar el resultado. Por defecto reparte 8 instantes.',
    shape: { times: z.array(zNum).max(16).optional(), from: zNum.optional(), to: zNum.optional(), count: zNum.max(16).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const duration = projectDuration(p)
      if (duration <= 0) throw new Error('El timeline está vacío')
      const from = a.from ?? 0
      const to = a.to ?? duration
      const count = a.count ?? 8
      const times = (a.times ?? Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.5)) / count)).map((t: number) => Math.min(t, duration - 0.02))
      const jpeg = await renderTimelineSheet(p, times, p.format.height > p.format.width ? 200 : 320)
      ctx.showMedia?.(`Revisión de ${times.length} fotogramas`, jpeg)
      return { content: [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: `Fotogramas del timeline en: ${times.map(n).join(', ')} s` }] }
    }
  },
  {
    name: 'propose_plan', readOnly: true,
    description: 'Muestra tu plan al usuario y espera su respuesta. Devuelve "aprobado", cambios pedidos o "rechazado".',
    shape: { title: z.string(), summary: z.string().describe('Una o dos frases: qué video resultará'), steps: z.array(z.string()).max(8) },
    async run(a, ctx) {
      if (!ctx.propose) return 'No hay interfaz de aprobación en esta conexión. Sigue lo que pidió el usuario.'
      return ctx.propose(a)
    }
  },
  {
    name: 'assemble_sequence',
    description: 'Arma el corte desde una lista ordenada de rangos de origen (edición en papel). Reemplaza la pista principal salvo que replace=false. Los bordes se ajustan a palabras y a cambios de plano, para no dejar fotogramas sueltos.',
    shape: {
      ranges: z.array(z.object({ assetId: zId, in: zNum, out: zNum, label: z.string().optional() })).min(1),
      replace: z.boolean().optional(), trackId: zId.optional(), snap: z.boolean().optional()
    },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const ranges = a.ranges.map((r: any) => {
        if (a.snap === false) return r
        const words = snapToWords(p, r.assetId, r.in, r.out)
        return { ...r, ...snapToScenes(p, r.assetId, words.in, words.out) }
      })
      const res = edit(ctx, [{ op: 'assemble_sequence', args: { ranges, replace: a.replace, trackId: a.trackId } }], `Armar corte de ${ranges.length} tramos`)
      return `Listo. ${brief(res.project)}`
    }
  },
  {
    name: 'remove_ranges',
    description: 'Quita rangos del timeline y cierra el hueco en todas las pistas. Tiempos de timeline.',
    shape: { ranges: z.array(z.object({ s: zNum, e: zNum })).min(1), reason: z.string().optional() },
    async run(a, ctx) {
      const res = edit(ctx, [{ op: 'remove_ranges', args: { ranges: a.ranges } }], a.reason ?? `Quitar ${a.ranges.length} tramos`)
      return `Listo. ${brief(res.project)}`
    }
  },
  {
    name: 'remove_silences',
    description: 'Quita silencios del corte actual. minSilence: duración mínima para quitar. padding: aire que se deja a cada lado.',
    shape: { minSilence: zNum.default(0.35), padding: zNum.default(0.06) },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const ranges: { s: number; e: number }[] = []
      for (const clip of mainVideoClips(p)) {
        const data = readAssetData(p.id, clip.assetId)
        if (!data) continue
        const srcEnd = clip.in + clip.duration * clip.speed
        for (const sil of data.silences) {
          let s = Math.max(sil.s + a.padding, clip.in)
          let e = Math.min(sil.e - a.padding, srcEnd)
          if (e - s < a.minSilence - 2 * a.padding || e <= s) continue
          // Un silencio pegado al borde se lleva el borde: no deja clips diminutos.
          if (s - clip.in < 0.15) s = clip.in
          if (srcEnd - e < 0.15) e = srcEnd
          ranges.push({ s: clip.start + (s - clip.in) / clip.speed, e: clip.start + (e - clip.in) / clip.speed })
        }
      }
      if (!ranges.length) return 'No hay silencios que quitar con ese umbral.'
      const before = projectDuration(p)
      const res = edit(ctx, [{ op: 'remove_ranges', args: { ranges } }], `Quitar ${ranges.length} silencios`)
      return `Quité ${ranges.length} silencios (${n(before - projectDuration(res.project))} s). ${brief(res.project)}`
    }
  },
  {
    name: 'remove_filler_words',
    description: 'Quita muletillas del corte. Las ambiguas ("este", "bueno", "pues", "o sea") solo se quitan si están aisladas por pausas o comas, para no dañar frases como "este video". Devuelve qué quitó con su contexto.',
    shape: { extra: z.array(z.string()).optional().describe('Muletillas adicionales'), dryRun: z.boolean().optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const words = timelineWords(p, allTranscripts(p))
      const clear = new Set(['eh', 'ehh', 'em', 'emm', 'mmm', 'mm', 'aja', 'ah', ...(a.extra ?? []).map(norm)])
      const ambiguous = new Set(FILLERS_ES.map(norm).filter((w) => !clear.has(w)))
      const ranges: { s: number; e: number }[] = []
      const report: string[] = []
      for (let i = 0; i < words.length; i++) {
        const prevGap = i ? words[i].s - words[i - 1].e : 1
        const nextGap = i + 1 < words.length ? words[i + 1].s - words[i].e : 1
        const single = norm(words[i].w)
        const pair = i + 1 < words.length ? `${single} ${norm(words[i + 1].w)}` : ''
        const hasComma = /,$/.test(words[i].w) || (i > 0 && /[,.]$/.test(words[i - 1].w))
        const isolated = hasComma || prevGap > 0.12 || nextGap > 0.12
        let span = 0
        if (clear.has(single)) span = 1
        else if (ambiguous.has(pair) && isolated) span = 2
        else if (ambiguous.has(single) && isolated && (/,$/.test(words[i].w) || (prevGap > 0.12 && nextGap > 0.12))) span = 1
        if (!span) continue
        const last = words[i + span - 1]
        ranges.push({ s: words[i].s - 0.02, e: last.e + 0.02 })
        report.push(`[${n(words[i].s)}] …${words.slice(Math.max(0, i - 3), i).map((w) => w.w).join(' ')} **${words.slice(i, i + span).map((w) => w.w).join(' ')}** ${words.slice(i + span, i + span + 3).map((w) => w.w).join(' ')}…`)
        i += span - 1
      }
      if (!ranges.length) return 'No encontré muletillas.'
      if (a.dryRun) return `Candidatas (sin aplicar):\n${report.join('\n')}`
      const res = edit(ctx, [{ op: 'remove_ranges', args: { ranges } }], `Quitar ${ranges.length} muletillas`)
      return `Quité ${ranges.length} muletillas. ${brief(res.project)}\n${report.join('\n')}`
    }
  },
  {
    name: 'split_clip',
    description: 'Divide en un instante del timeline. Sin clipId divide todo lo que pase por ese punto.',
    shape: { time: zNum, clipId: zId.optional() },
    async run(a, ctx) { return `Listo. ${brief(edit(ctx, [{ op: 'split_clip', args: a }], `Dividir en ${n(a.time)} s`).project)}` }
  },
  {
    name: 'trim_clip',
    description: 'Cambia inicio o fin de un clip en tiempos de timeline. Deja un hueco y no mueve lo demás: para quitar material sin hueco usa remove_ranges.',
    shape: { clipId: zId, start: zNum.optional(), end: zNum.optional() },
    async run(a, ctx) { return `Listo. ${brief(edit(ctx, [{ op: 'trim_clip', args: a }], 'Recortar clip').project)}` }
  },
  {
    name: 'move_clip',
    description: 'Mueve un clip a otro instante o pista.',
    shape: { clipId: zId, start: zNum.optional(), trackId: zId.optional() },
    async run(a, ctx) { return `Listo. ${brief(edit(ctx, [{ op: 'move_clip', args: a }], 'Mover clip').project)}` }
  },
  {
    name: 'delete_clips',
    description: 'Borra clips. Con ripple=true cierra el hueco en todas las pistas.',
    shape: { clipIds: z.array(zId).min(1), ripple: z.boolean().optional() },
    async run(a, ctx) { return `Listo. ${brief(edit(ctx, [{ op: 'delete_clips', args: a }], `Borrar ${a.clipIds.length} clips`).project)}` }
  },
  {
    name: 'add_clip',
    description: 'Añade un medio al timeline. Si no indicas pista ni inicio, lo pone al final de la pista adecuada. Una pista no admite clips solapados: si el tramo está ocupado, el clip va a otra pista libre. Devuelve el id y la pista donde quedó. Para una transición, pon los clips seguidos en la misma pista y usa add_transition.',
    shape: { assetId: zId, start: zNum.optional(), trackId: zId.optional(), in: zNum.optional(), duration: zNum.optional(), volume: zNum.optional() },
    async run(a, ctx) {
      const res = edit(ctx, [{ op: 'add_clip', args: a }], 'Añadir clip')
      const at = res.placed[0]
      const moved = at.requestedTrackId ? ` No quedó en «${at.requestedTrackName}» porque se solapa con otro clip de esa pista.` : ''
      return `Clip ${at.clipId} en la pista «${at.trackName}» (${at.trackId}).${moved} ${brief(res.project)}`
    }
  },
  {
    name: 'set_speed',
    description: 'Cambia la velocidad de un clip (0.1 a 8). La duración cambia en proporción.',
    shape: { clipId: zId, speed: zNum },
    async run(a, ctx) { return `Listo. ${brief(edit(ctx, [{ op: 'set_speed', args: a }], `Velocidad ${a.speed}x`).project)}` }
  },
  {
    name: 'batch_edit',
    description: `Aplica muchas operaciones como una sola acción: rápido y barato. ${opSchemas}`,
    shape: { label: z.string(), operations: z.array(z.object({ op: z.string(), args: z.record(z.string(), z.any()) })).min(1) },
    async run(a, ctx) {
      const allowed = new Set(['move_clip', 'trim_clip', 'split_clip', 'delete_clips', 'set_transform', 'add_zoom', 'set_color', 'set_speed', 'set_audio', 'add_transition', 'add_text', 'edit_text'])
      for (const o of a.operations) if (!allowed.has(o.op)) throw new Error(`Operación no permitida en batch_edit: ${o.op}`)
      return `Listo: ${a.operations.length} operaciones. ${brief(edit(ctx, a.operations, a.label).project)}`
    }
  },
  {
    name: 'set_format',
    description: `Cambia el formato del lienzo. Opciones: ${FORMATS.map((f) => `${f.id} (${f.width}x${f.height})`).join(', ')}.`,
    shape: { formatId: z.string() },
    async run(a, ctx) {
      const f = findFormat(a.formatId)
      edit(ctx, [{ op: 'set_format', args: a }], `Formato ${f.name}`)
      return `Formato: ${f.name} ${f.width}x${f.height}. Considera smart_reframe en los clips con personas.`
    }
  },
  {
    name: 'smart_reframe',
    description: 'Sigue a la persona con detección de caras (o el punto de atención si no hay caras) y recorta con movimiento suave. Sin clipIds aplica a todos los clips de video principales. Corre en este Mac.',
    shape: { clipIds: z.array(zId).optional(), zoom: zNum.optional().describe('1 = encuadre mínimo que llena el lienzo') },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const clips = a.clipIds ? mainVideoClips(p).filter((c) => a.clipIds.includes(c.id)) : mainVideoClips(p)
      if (!clips.length) throw new Error('No hay clips de video')
      const calls: OpCall[] = []
      const report: string[] = []
      for (const clip of clips) {
        const res = await computeReframe(p, clip, { zoom: a.zoom })
        calls.push({ op: 'set_reframe', args: { clipId: clip.id, reframe: res.reframe } })
        report.push(`${clip.id}: cara en ${res.faces}/${res.total} muestras`)
      }
      edit(ctx, calls, `Seguimiento en ${clips.length} clips`)
      return `Listo.\n${report.join('\n')}`
    }
  },
  {
    name: 'set_transform',
    description: 'Posición, escala, rotación y opacidad. x,y: desplazamiento desde el centro en fracción del lienzo. keyframes: [{t,x?,y?,scale?,rotation?,opacity?,ease?}], t relativo al clip.',
    shape: {
      clipId: zId, x: zNum.optional(), y: zNum.optional(), scale: zNum.optional(), rotation: zNum.optional(), opacity: zNum.optional(),
      fit: z.enum(['cover', 'contain']).optional(), keyframes: z.array(z.any()).optional(), fadeIn: zNum.optional(), fadeOut: zNum.optional()
    },
    async run(a, ctx) { edit(ctx, [{ op: 'set_transform', args: a }], 'Ajustar transformación'); return 'Listo.' }
  },
  {
    name: 'add_zoom',
    description: 'Acercamiento en un tramo, en tiempos de timeline. style "smooth" entra suave; "punch" entra de golpe. amount: 1.1 = 10 %. x,y opcionales para desplazar. hold=true se queda acercado.',
    shape: { clipId: zId, start: zNum, end: zNum, amount: zNum.optional(), style: z.enum(['smooth', 'punch']).optional(), x: zNum.optional(), y: zNum.optional(), hold: z.boolean().optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'add_zoom', args: a }], `Zoom en ${n(a.start)} s`); return 'Listo.' }
  },
  {
    name: 'set_shape_mask',
    description: 'Máscara rectangular o elíptica. x,y,w,h en fracción del lienzo (0..1), x,y es la esquina. feather difumina. invert oculta el interior.',
    shape: { clipId: zId, shape: z.enum(['rect', 'ellipse']), x: zNum, y: zNum, w: zNum, h: zNum, feather: zNum.optional(), invert: z.boolean().optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'set_mask', args: { clipId: a.clipId, mask: maskFromArgs(a) } }], 'Máscara de forma'); return 'Listo.' }
  },
  {
    name: 'generate_matte',
    description: 'Recorta persona ("person") o sujeto principal ("subject") cuadro a cuadro con Apple Vision en el tramo del clip. Tarda unos segundos por cada segundo de video. Devuelve matteId; luego usa apply_matte_effect.',
    shape: { clipId: zId, mode: z.enum(['person', 'subject']).default('person'), fps: zNum.optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === a.clipId) as VideoClip | undefined
      if (!clip || clip.type !== 'video') throw new Error('generate_matte requiere un clip de video')
      const matte = await generateMatte(p, clip.assetId, a.mode, clip.in, clip.in + clip.duration * clip.speed, a.fps ?? 15)
      apply(ctx.projectId(), [{ op: 'add_matte', args: { matte } }], { author: ctx.author(), label: 'Máscara', silent: true })
      return `matteId=${matte.id} (${matte.frames} cuadros a ${matte.fps} fps).`
    }
  },
  {
    name: 'apply_matte_effect',
    description: 'Usa una máscara generada: "cutout" deja solo a la persona, "blur_background" desenfoca el fondo, "dim_background" lo oscurece. amount: intensidad 0..1. invert aplica al fondo.',
    shape: { clipId: zId, matteId: zId, effect: z.enum(['cutout', 'blur_background', 'dim_background']), amount: zNum.optional(), feather: zNum.optional(), invert: z.boolean().optional() },
    async run(a, ctx) {
      const mask: Mask = { type: 'matte', matteId: a.matteId, effect: a.effect, invert: a.invert ?? false, feather: a.feather ?? 1.5, amount: a.amount ?? 0.6 }
      edit(ctx, [{ op: 'set_mask', args: { clipId: a.clipId, mask } }], `Efecto de máscara: ${a.effect}`)
      return 'Listo.'
    }
  },
  {
    name: 'clear_mask',
    description: 'Quita la máscara de un clip.',
    shape: { clipId: zId },
    async run(a, ctx) { edit(ctx, [{ op: 'set_mask', args: { clipId: a.clipId } }], 'Quitar máscara'); return 'Listo.' }
  },
  {
    name: 'text_behind_subject',
    description: 'Crea el efecto de texto detrás de la persona: pone el texto sobre el video y encima una copia recortada de la persona. Requiere matteId del mismo clip.',
    shape: { clipId: zId, matteId: zId, text: z.string(), start: zNum.optional(), duration: zNum.optional(), style: z.record(z.string(), z.any()).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const clip = p.tracks.flatMap((t) => t.clips).find((c) => c.id === a.clipId) as VideoClip | undefined
      if (!clip || clip.type !== 'video') throw new Error('Requiere un clip de video')
      const start = a.start ?? clip.start
      const duration = a.duration ?? clip.duration
      const srcIn = sourceTimeOf(clip, start)
      const textTrack = p.tracks.find((t) => t.kind === 'text' && t.name === 'Fondo') ? [] : [{ op: 'add_track', args: { kind: 'text', name: 'Fondo', index: p.tracks.findIndex((t) => t.clips.some((c) => c.id === clip.id)) + 1 } }]
      const res1 = edit(ctx, textTrack as OpCall[], 'Pista de texto de fondo')
      const fondo = res1.project.tracks.find((t) => t.kind === 'text' && t.name === 'Fondo')!
      const overlayIndex = res1.project.tracks.findIndex((t) => t.id === fondo.id) + 1
      const res2 = edit(ctx, [
        { op: 'add_text', args: { text: a.text, start, duration, trackId: fondo.id, style: { size: 0.14, weight: 900, y: 0.35, ...a.style } } },
        { op: 'add_track', args: { kind: 'video', name: 'Persona', index: overlayIndex } }
      ], 'Texto detrás de la persona')
      const personTrack = res2.project.tracks[overlayIndex]
      const res3 = edit(ctx, [{ op: 'add_clip', args: { assetId: clip.assetId, start, in: srcIn, duration, trackId: personTrack.id, volume: 0 } }], 'Copia recortada')
      const copyId = res3.lastClipId!
      const mask: Mask = { type: 'matte', matteId: a.matteId, effect: 'cutout', invert: false, feather: 1.5, amount: 1 }
      const patch: Partial<VideoClip> = { transform: clip.transform, mask, ...(clip.reframe ? { reframe: clip.reframe } : {}), speed: clip.speed }
      edit(ctx, [{ op: 'update_clip', args: { clipId: copyId, patch } }], 'Aplicar recorte')
      return `Listo. Copia recortada ${copyId}.`
    }
  },
  {
    name: 'set_color',
    description: 'Ajuste de color: brightness, contrast, saturation (1 = neutro), temperature (-1 frío a 1 cálido), vignette (0 a 1), exposure (estops, 0 = neutro), highlights (-1 recupera cielos quemados a 1), shadows (-1 a 1, positivo sube sombras). keyframes: lista [{t (s desde el inicio del clip), ...campos, ease?}] para animar. clipIds o all=true.',
    shape: { clipIds: z.array(zId).optional(), all: z.boolean().optional(), brightness: zNum.optional(), contrast: zNum.optional(), saturation: zNum.optional(), temperature: zNum.optional(), vignette: zNum.optional(), exposure: zNum.optional(), highlights: zNum.optional(), shadows: zNum.optional(), keyframes: z.array(z.object({ t: zNum, brightness: zNum.optional(), contrast: zNum.optional(), saturation: zNum.optional(), temperature: zNum.optional(), vignette: zNum.optional(), exposure: zNum.optional(), highlights: zNum.optional(), shadows: zNum.optional(), ease: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'spring']).optional() })).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const { clipIds, all, ...values } = a
      const ids: string[] = all ? p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' || c.type === 'image').map((c) => c.id) : clipIds ?? []
      if (!ids.length) throw new Error('Indica clipIds o all=true')
      edit(ctx, ids.map((clipId) => ({ op: 'set_color', args: { clipId, ...values } })), `Color en ${ids.length} clips`)
      return 'Listo.'
    }
  },
  {
    name: 'add_transition',
    description: 'Transición de entrada a un clip, desde el anterior: fade, slide_left, slide_up, zoom, wipe, none. anchor: start (empieza en el corte, por defecto), center (centrada en el corte, ideal para cortes al beat) o end (termina en el corte). El audio también se funde.',
    shape: { clipId: zId, type: z.enum(['fade', 'slide_left', 'slide_up', 'zoom', 'wipe', 'none']), duration: zNum.optional(), anchor: z.enum(['start', 'center', 'end']).optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'add_transition', args: a }], `Transición ${a.type}`); return 'Listo.' }
  },
  {
    name: 'add_text',
    description: `Añade un título o rótulo. style opcional: ${Object.keys(DEFAULT_TEXT_STYLE).join(', ')}. x,y son ancla 0..1. size es fracción de la altura. animationIn: none, fade, up, pop, typewriter. background para caja de color.`,
    shape: { text: z.string(), start: zNum, duration: zNum, style: z.record(z.string(), z.any()).optional() },
    async run(a, ctx) {
      const res = edit(ctx, [{ op: 'add_text', args: a }], `Texto: ${a.text.slice(0, 30)}`)
      return `Clip ${res.lastClipId}.`
    }
  },
  {
    name: 'edit_text',
    description: 'Cambia el contenido, estilo o tiempos de un clip de texto.',
    shape: { clipId: zId, text: z.string().optional(), style: z.record(z.string(), z.any()).optional(), start: zNum.optional(), duration: zNum.optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'edit_text', args: a }], 'Editar texto'); return 'Listo.' }
  },
  {
    name: 'generate_captions',
    description: `Crea subtítulos palabra por palabra desde la transcripción del corte actual. Presets: ${Object.keys(CAPTION_PRESETS).join(', ')}. style sobrescribe valores del preset.`,
    shape: { preset: z.string().optional(), style: z.record(z.string(), z.any()).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const words = timelineWords(p, allTranscripts(p))
      if (!words.length) throw new Error('El corte no tiene palabras transcritas. Revisa el análisis del medio.')
      const res = edit(ctx, [{ op: 'set_captions', args: { words: words.map((w) => ({ text: w.w, s: w.s, e: w.e })), preset: a.preset, style: a.style } }], 'Generar subtítulos')
      const preview = words.slice(0, 40).map((w) => w.w).join(' ')
      return `Subtítulos: ${words.length} palabras. ${brief(res.project)}\nInicio: ${preview}…`
    }
  },
  {
    name: 'set_caption_style',
    description: 'Cambia preset o valores de los subtítulos: font, weight, size, color, highlight, background, outline, shadow, uppercase, y, maxWords, maxChars, animation.',
    shape: { preset: z.string().optional(), style: z.record(z.string(), z.any()).optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'set_caption_style', args: a }], 'Estilo de subtítulos'); return 'Listo.' }
  },
  {
    name: 'fix_caption_word',
    description: 'Corrige una palabra en todos los subtítulos, por ejemplo un nombre propio mal transcrito.',
    shape: { find: z.string(), replace: z.string() },
    async run(a, ctx) { edit(ctx, [{ op: 'replace_caption_text', args: a }], `Corregir "${a.find}"`); return 'Listo.' }
  },
  {
    name: 'generate_image',
    description: 'Genera una imagen con Gemini y la agrega a los medios. Devuelve el id. Sé concreto en sujeto, luz y encuadre. Si la imagen va a pantalla completa, usa el aspecto del proyecto.',
    shape: { prompt: z.string(), aspect: z.enum(['9:16', '16:9', '1:1', '4:5', '3:4', '4:3']).optional(), name: z.string().optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const ratio = p.format.width / p.format.height
      const aspect = a.aspect ?? (ratio < 0.7 ? '9:16' : ratio < 0.9 ? '4:5' : ratio < 1.2 ? '1:1' : '16:9')
      const asset = await generateImage(p.id, { prompt: a.prompt, aspect, name: a.name, author: ctx.author() })
      return `assetId=${asset.id}. Usa insert_image para colocarla.`
    }
  },
  {
    name: 'insert_image',
    description: 'Inserta una imagen como superposición en un tramo, con movimiento suave. motion: "zoom_in", "zoom_out", "none". scale menor a 1 la deja como recuadro; x,y la desplazan.',
    shape: { assetId: zId, start: zNum, duration: zNum, motion: z.enum(['zoom_in', 'zoom_out', 'none']).optional(), scale: zNum.optional(), x: zNum.optional(), y: zNum.optional(), fade: zNum.optional() },
    async run(a, ctx) {
      const res = edit(ctx, [{ op: 'add_clip', args: { assetId: a.assetId, start: a.start, duration: a.duration, trackId: findOverlayTrack(getProject(ctx.projectId())) } }], 'Insertar imagen')
      const id = res.lastClipId!
      const motion = a.motion ?? 'zoom_in'
      const kenBurns: ImageClip['kenBurns'] | undefined = motion === 'none' ? undefined : motion === 'zoom_in' ? { fromScale: 1, toScale: 1.12, fromX: 0, toX: 0, fromY: 0, toY: 0 } : { fromScale: 1.12, toScale: 1, fromX: 0, toX: 0, fromY: 0, toY: 0 }
      const patch: Partial<ImageClip> = { fadeIn: a.fade ?? 0.2, fadeOut: a.fade ?? 0.2, ...(kenBurns ? { kenBurns } : {}) }
      edit(ctx, [
        { op: 'update_clip', args: { clipId: id, patch } },
        { op: 'set_transform', args: { clipId: id, scale: a.scale, x: a.x, y: a.y } }
      ], 'Ajustar imagen')
      return `Clip ${id}.`
    }
  },
  {
    name: 'set_audio',
    description: 'Volumen (1 = original, 0 = mudo) y fundidos de audio de un clip.',
    shape: { clipId: zId, volume: zNum.optional(), audioFadeIn: zNum.optional(), audioFadeOut: zNum.optional() },
    async run(a, ctx) { edit(ctx, [{ op: 'set_audio', args: a }], 'Ajustar audio'); return 'Listo.' }
  },
  {
    name: 'add_music',
    description: 'Añade una pista de música que ya esté en los medios, cubriendo el timeline, con fundidos. Con duck=true baja donde hay voz.',
    shape: { assetId: zId, level: zNum.default(0.15), duck: z.boolean().default(true), start: zNum.optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const asset = p.assets.find((x) => x.id === a.assetId)
      if (!asset || asset.kind !== 'audio') throw new Error('add_music requiere un medio de audio')
      const start = a.start ?? 0
      const duration = Math.min(asset.duration, Math.max(0.5, projectDuration(p) - start))
      const res = edit(ctx, [{ op: 'add_clip', args: { assetId: a.assetId, start, duration, volume: a.level } }], `Música: ${asset.name}`)
      const id = res.lastClipId!
      const duck = a.duck ? mergeRanges(timelineWords(p, allTranscripts(p), (k) => k === 'video').map((w) => ({ s: w.s - start, e: w.e - start })), 0.6).map((r) => ({ start: r.s, end: r.e, level: 0.45 })) : undefined
      edit(ctx, [{ op: 'set_audio', args: { clipId: id, audioFadeIn: 0.6, audioFadeOut: 1.2, duck } }], 'Atenuar música bajo la voz')
      return `Clip ${id}. Duración ${n(duration)} s, ${duck?.length ?? 0} tramos atenuados.`
    }
  },
  {
    name: 'normalize_audio',
    description: 'Mide la sonoridad de la mezcla y ajusta el volumen de todas las voces al objetivo (por defecto -14 LUFS, el estándar de redes).',
    shape: { target: zNum.default(-14) },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const measured = await measureLoudness(p)
      if (measured === null) return 'No hay audio que nivelar.'
      const gain = Math.min(4, Math.max(0.1, Math.pow(10, (a.target - measured) / 20)))
      const calls = p.tracks.flatMap((t) => t.clips).filter((c) => c.type === 'video' || c.type === 'audio').map((c: any) => ({ op: 'set_audio', args: { clipId: c.id, volume: +(c.volume * gain).toFixed(3) } }))
      edit(ctx, calls, `Nivelar a ${a.target} LUFS`)
      return `Medido ${measured.toFixed(1)} LUFS. Ganancia ${gain.toFixed(2)}x para llegar a ${a.target} LUFS.`
    }
  },
  {
    name: 'get_animation', readOnly: true,
    description: 'Estado del video animado: formato, si usa voz y cada escena con su id, estado, duración y narración.',
    shape: {},
    async run(_a, ctx) {
      const p = getProject(ctx.projectId())
      if (!p.animation) return `Este proyecto no es un video animado. Formatos disponibles: ${listAnimFormats().map((f) => f.id).join(', ')}. Usa start_animation si el usuario quiere uno.`
      const f = getAnimFormat(p.animation.formatId)
      const scenes = p.animation.scenes.map((s, i) => `${i + 1}. ${s.id} «${s.title}» [${s.status}${s.duration ? ` ${n(s.duration)} s` : ''}${s.voiceDuration ? `, voz ${n(s.voiceDuration)} s` : ''}]${s.error ? ` ERROR: ${s.error.slice(0, 200)}` : ''}\n   Narración: ${s.narration || '(sin narración)'}`)
      return `Formato: ${f?.name ?? p.animation.formatId} (${p.animation.formatId}) · Lienzo ${p.format.width}x${p.format.height} · Voz de borrador: ${p.animation.voice ? 'sí' : 'no'}\n${scenes.join('\n') || 'Sin escenas todavía.'}`
    }
  },
  {
    name: 'start_animation',
    description: 'Convierte el proyecto en un video animado con un formato (explicativo-2d, tipografia-cinetica, pizarra, explicativo-3d). voice=true crea una voz de borrador del sistema por escena.',
    shape: { formatId: z.string(), voice: z.boolean().default(false) },
    async run(a, ctx) {
      if (!getAnimFormat(a.formatId)) throw new Error(`No existe el formato ${a.formatId}. Opciones: ${listAnimFormats().map((f) => f.id).join(', ')}`)
      edit(ctx, [{ op: 'set_animation', args: { formatId: a.formatId, voice: a.voice } }], `Video animado: ${a.formatId}`)
      return 'Listo. Lee read_format_guide antes de escribir escenas.'
    }
  },
  {
    name: 'read_format_guide', readOnly: true,
    description: 'Guía completa del formato animado del proyecto: estilo, reglas del entorno, API del kit y una escena de ejemplo. Léela una vez antes de escribir escenas.',
    shape: { formatId: z.string().optional() },
    async run(a, ctx) {
      const id = a.formatId ?? getProject(ctx.projectId()).animation?.formatId
      if (!id) throw new Error('El proyecto no tiene formato animado. Usa start_animation.')
      return formatGuide(id)
    }
  },
  {
    name: 'write_scene',
    description: 'Crea o reemplaza una escena animada con su HTML completo. Sin sceneId crea una escena nueva (al final o en index). narration es lo que dice la voz. Después usa render_scenes.',
    shape: { sceneId: zId.optional(), title: z.string(), narration: z.string(), html: z.string(), index: zNum.optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      if (!p.animation) throw new Error('El proyecto no es un video animado. Usa start_animation.')
      if (a.sceneId && !p.animation.scenes.some((s) => s.id === a.sceneId)) throw new Error(`No existe la escena ${a.sceneId}`)
      const id = a.sceneId ?? shortId()
      writeSceneHtml(p.id, id, a.html)
      edit(ctx, [{ op: 'upsert_scene', args: { scene: { id, title: a.title, narration: a.narration, status: 'draft', error: undefined }, index: a.index } }], `Escena: ${a.title}`)
      return `Escena ${id} guardada. Grábala con render_scenes.`
    }
  },
  {
    name: 'edit_scene',
    description: 'Reemplaza un fragmento exacto del HTML de una escena, como buscar y reemplazar. Para cambios pequeños gasta mucho menos que reescribirla. find debe aparecer una sola vez, salvo que uses all.',
    shape: { sceneId: zId, find: z.string(), replace: z.string(), all: z.boolean().optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const html = readSceneHtml(p.id, a.sceneId)
      const count = html.split(a.find).length - 1
      if (!count) throw new Error('No encontré ese fragmento en la escena. Léela con read_scene y copia el texto exacto.')
      if (count > 1 && !a.all) throw new Error(`El fragmento aparece ${count} veces. Hazlo más específico o usa all: true.`)
      writeSceneHtml(p.id, a.sceneId, a.all ? html.split(a.find).join(a.replace) : html.replace(a.find, a.replace))
      edit(ctx, [{ op: 'upsert_scene', args: { scene: { id: a.sceneId, status: 'draft', error: undefined } } }], 'Editar escena')
      return `Escena ${a.sceneId} editada. Grábala con render_scenes.`
    }
  },
  {
    name: 'read_scene', readOnly: true,
    description: 'Devuelve el HTML de una escena.',
    shape: { sceneId: zId },
    async run(a, ctx) { return readSceneHtml(ctx.projectId(), a.sceneId) }
  },
  {
    name: 'update_scene',
    description: 'Cambia el título o la narración de una escena sin tocar su animación. Si cambia la narración y hay voz, la voz se regenera al grabar.',
    shape: { sceneId: zId, title: z.string().optional(), narration: z.string().optional() },
    async run(a, ctx) {
      const scene: Record<string, unknown> = { id: a.sceneId, status: 'draft' }
      if (a.title !== undefined) scene.title = a.title
      if (a.narration !== undefined) scene.narration = a.narration
      edit(ctx, [{ op: 'upsert_scene', args: { scene } }], 'Editar escena')
      return 'Listo. Grábala con render_scenes.'
    }
  },
  {
    name: 'render_scenes',
    description: 'Graba escenas a video (con su voz si el proyecto la usa) y arma la línea de tiempo en orden. Pasa siempre los ids de las escenas que te tocan; sin sceneIds graba todas las que tienen cambios. Devuelve los errores de JavaScript para que los corrijas.',
    shape: { sceneIds: z.array(zId).optional() },
    async run(a, ctx) {
      const results = await renderScenes(ctx.projectId(), a.sceneIds, ctx.author())
      ctx.onEdit?.()
      const p = getProject(ctx.projectId())
      const lines = results.map((r) => `${r.ok ? 'OK' : 'ERROR'} ${r.id} (${p.animation?.scenes.find((s) => s.id === r.id)?.title ?? ''}): ${r.message}`)
      return `${lines.join('\n') || 'No había escenas con cambios.'}\n${brief(p)}`
    }
  },
  {
    name: 'look_at_scene', readOnly: true,
    description: 'Muestra fotogramas de una escena ya grabada, con su tiempo, para revisar que se lea bien y que nada quede cortado.',
    shape: { sceneId: zId, count: zNum.max(12).optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const scene = p.animation?.scenes.find((s) => s.id === a.sceneId)
      const asset = p.assets.find((x) => x.id === scene?.assetId)
      if (!scene || !asset) throw new Error('Esa escena todavía no está grabada. Usa render_scenes.')
      const count = a.count ?? 4
      const times = Array.from({ length: count }, (_, i) => (asset.duration * (i + 0.5)) / count)
      const vertical = asset.height > asset.width
      const jpeg = await contactSheet(asset.path, times, vertical ? 200 : 320, vertical ? Math.min(count, 6) : 4)
      return { content: [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: `Escena «${scene.title}», fotogramas en ${times.map(n).join(', ')} s` }] }
    }
  },
  {
    name: 'reorder_scenes',
    description: 'Cambia el orden de las escenas y vuelve a armar la línea de tiempo.',
    shape: { order: z.array(zId).min(1) },
    async run(a, ctx) {
      edit(ctx, [{ op: 'reorder_scenes', args: { order: a.order } }, { op: 'assemble_animation', args: {} }], 'Ordenar escenas')
      return `Listo. ${brief(getProject(ctx.projectId()))}`
    }
  },
  {
    name: 'delete_scene',
    description: 'Quita una escena del video y vuelve a armar la línea de tiempo.',
    shape: { sceneId: zId },
    async run(a, ctx) {
      edit(ctx, [{ op: 'remove_scene', args: { sceneId: a.sceneId } }, { op: 'assemble_animation', args: {} }], 'Quitar escena')
      return `Listo. ${brief(getProject(ctx.projectId()))}`
    }
  },
  {
    name: 'checkpoint',
    description: 'Guarda un punto de control con nombre, al que se puede volver.',
    shape: { label: z.string() },
    async run(a, ctx) { const e = checkpoint(ctx.projectId(), a.label, ctx.author()); return `Punto de control ${e.id}.` }
  },
  {
    name: 'undo',
    description: 'Deshace la última edición.',
    shape: {},
    async run(_a, ctx) { return `Deshecho. ${brief(undo(ctx.projectId()))}` }
  },
  {
    name: 'restore_checkpoint',
    description: 'Vuelve a un punto de control por su id.',
    shape: { id: zId },
    async run(a, ctx) { return `Restaurado. ${brief(restore(ctx.projectId(), a.id))}` }
  },
  {
    name: 'list_styles', readOnly: true,
    description: 'Lista los estilos de edición y marcas guardados por el usuario.',
    shape: {},
    async run() {
      return `Estilos:\n${listStyles().map((s) => `- ${s.id}: ${s.name}. ${s.description}`).join('\n')}\n\nMarcas:\n${listBrands().map((b) => `- ${b.id}: ${b.name}. ${b.description}`).join('\n')}`
    }
  },
  {
    name: 'read_style', readOnly: true,
    description: 'Lee las instrucciones y parámetros de un estilo o las reglas de una marca.',
    shape: { styleId: z.string().optional(), brandId: z.string().optional() },
    async run(a) {
      const s = getStyle(a.styleId)
      const b = getBrand(a.brandId)
      if (!s && !b) throw new Error('No existe ese estilo o marca')
      return [s && `${s.skill}\n\nParámetros: ${JSON.stringify(s.params)}`, b && `Marca ${b.name}\n${b.rules}`].filter(Boolean).join('\n\n')
    }
  },
  {
    name: 'look_at_style_examples', readOnly: true,
    description: 'Muestra fotogramas de los videos de ejemplo de un estilo, para ver el resultado que busca. Por defecto usa el estilo del proyecto y prefiere las referencias sobre los demos.',
    shape: { styleId: z.string().optional(), count: zNum.max(16).optional() },
    async run(a, ctx) {
      const style = getStyle(a.styleId ?? getProject(ctx.projectId()).recipe.styleId)
      if (!style) throw new Error('No hay un estilo elegido')
      const example = style.examples?.find((e) => e.kind === 'reference') ?? style.examples?.[0]
      if (!example?.path) return `El estilo ${style.name} no tiene videos de ejemplo.`
      const count = a.count ?? 8
      const times = Array.from({ length: count }, (_, i) => (example.duration * (i + 0.5)) / count)
      const vertical = example.height > example.width
      const jpeg = await contactSheet(example.path, times, vertical ? 170 : 280, vertical ? 8 : 4)
      const label = example.kind === 'reference' ? 'referencia del usuario' : 'demo generado por la app, no es un video del usuario'
      return { content: [{ type: 'image', data: jpeg.toString('base64'), mimeType: 'image/jpeg' }, { type: 'text', text: `${example.title} (${label}), ${n(example.duration)} s. Fotogramas en: ${times.map(n).join(', ')} s` }] }
    }
  },
  {
    name: 'save_style',
    description: 'Crea o actualiza un estilo de edición. Úsalo cuando el usuario pida guardar una forma de editar o aprender de un video de referencia.',
    shape: {
      id: z.string().optional(), name: z.string(), description: z.string(), collection: z.string().default('Mis estilos'), accent: z.string().default('#0A84FF'),
      formats: z.array(z.string()).default(['reel']), skill: z.string().describe('Instrucciones en Markdown para futuras ediciones'),
      referenceAssetIds: z.array(zId).optional().describe('Videos del proyecto de los que sale el estilo. Quedan guardados como sus ejemplos.'),
      params: z.object({
        targetShot: zNum.default(4), removeSilences: z.boolean().default(true), silenceMin: zNum.default(0.4), padding: zNum.default(0.08), removeFillers: z.boolean().default(true),
        captions: z.string().optional(), zoomEvery: zNum.default(0), zoomAmount: zNum.default(1.1), brollEvery: zNum.default(0), brollPrompt: z.string().default(''),
        transition: z.string().default('cut'), musicMood: z.string().default(''), musicLevel: zNum.default(0)
      })
    },
    async run(a, ctx) {
      const p = a.params
      const existing = a.id ? getStyle(a.id) : undefined
      const saved = saveStyle({
        id: a.id ?? '', name: a.name, description: a.description, collection: a.collection, favorite: existing?.favorite ?? false, accent: a.accent,
        formats: a.formats, skill: a.skill, examples: existing?.examples, updatedAt: Date.now(),
        params: {
          pace: { targetShot: p.targetShot, removeSilences: p.removeSilences, silenceMin: p.silenceMin, padding: p.padding, removeFillers: p.removeFillers },
          captions: p.captions, zooms: { enabled: p.zoomEvery > 0, every: p.zoomEvery, amount: p.zoomAmount },
          broll: { enabled: p.brollEvery > 0, every: p.brollEvery, prompt: p.brollPrompt }, transition: p.transition,
          music: { enabled: p.musicLevel > 0, mood: p.musicMood, level: p.musicLevel }
        }
      })
      const assets = (a.referenceAssetIds ?? []).map((id: string) => getProject(ctx.projectId()).assets.find((x) => x.id === id))
      for (const asset of assets) {
        if (!asset) throw new Error(`Estilo ${saved.id} guardado, pero uno de los medios de referencia no existe.`)
        await addStyleExample(saved.id, asset.path, { kind: 'reference', title: asset.name, source: asset.name })
      }
      return `Estilo guardado: ${saved.id}, con ${assets.length} videos de referencia.`
    }
  },
  {
    name: 'export_video',
    description: 'Exporta el video a la carpeta del proyecto en segundo plano y espera hasta terminar. preset: social, master, draft. Solo si te lo piden.',
    shape: { preset: z.enum(['social', 'master', 'draft']).default('social'), filename: z.string().optional() },
    async run(a, ctx) {
      const p = getProject(ctx.projectId())
      const safe = (a.filename ?? p.name).replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'video'
      const dir = join(app.getPath('videos'), 'RawCut')
      mkdirSync(dir, { recursive: true })
      const out = join(dir, `${safe}-${shortId().slice(0, 4)}.mp4`)
      await exportProject(p.id, a.preset, out)
      return `Exportado en ${out}.`
    }
  }
]

function findOverlayTrack(p: Project): string | undefined {
  return p.tracks.find((t) => t.kind === 'video' && t.name === 'Superposición')?.id ?? p.tracks.filter((t) => t.kind === 'video').at(-1)?.id
}

/** Traduce una llamada a una frase corta para el panel de agentes. */
export function describeActivity(name: string, input: any): string {
  const map: Record<string, string> = {
    get_overview: 'Revisando el proyecto', get_timeline: 'Leyendo el timeline', analyze_media: 'Analizando el material',
    get_transcript: 'Leyendo la transcripción', find_in_transcript: `Buscando "${input?.query ?? ''}"`, find_retakes: 'Buscando tomas repetidas',
    look_at_media: 'Mirando el material', look_at_timeline: 'Revisando fotogramas', propose_plan: 'Esperando tu aprobación',
    assemble_sequence: `Armando el corte con ${input?.ranges?.length ?? ''} tramos`, remove_ranges: input?.reason ?? 'Quitando tramos', remove_silences: 'Quitando silencios',
    remove_filler_words: 'Quitando muletillas', split_clip: 'Dividiendo un clip', trim_clip: 'Ajustando un clip', move_clip: 'Moviendo un clip', delete_clips: 'Borrando clips', add_clip: 'Añadiendo un clip',
    set_speed: 'Cambiando la velocidad', batch_edit: input?.label ?? 'Aplicando cambios', set_format: `Cambiando a ${input?.formatId ?? 'otro formato'}`, smart_reframe: 'Siguiendo al sujeto',
    set_transform: 'Ajustando el encuadre', add_zoom: 'Añadiendo un zoom', set_shape_mask: 'Creando una máscara', generate_matte: 'Recortando a la persona', apply_matte_effect: 'Aplicando la máscara',
    clear_mask: 'Quitando una máscara', text_behind_subject: 'Texto detrás de la persona', set_color: 'Ajustando el color', add_transition: 'Añadiendo una transición', add_text: 'Añadiendo texto', edit_text: 'Editando texto',
    generate_captions: 'Generando subtítulos', set_caption_style: 'Ajustando subtítulos', fix_caption_word: `Corrigiendo "${input?.find ?? ''}"`, generate_image: 'Generando una imagen', insert_image: 'Insertando una imagen',
    set_audio: 'Ajustando el audio', add_music: 'Añadiendo música', normalize_audio: 'Nivelando el audio', checkpoint: 'Guardando punto de control', undo: 'Deshaciendo', restore_checkpoint: 'Restaurando', list_styles: 'Consultando estilos', read_style: 'Leyendo un estilo', look_at_style_examples: 'Mirando ejemplos del estilo',
    get_animation: 'Revisando las escenas', start_animation: 'Preparando el video animado', read_format_guide: 'Leyendo la guía del formato', write_scene: `Animando «${input?.title ?? 'escena'}»`,
    edit_scene: 'Ajustando una escena', read_scene: 'Leyendo una escena', update_scene: 'Cambiando el guion', render_scenes: 'Grabando escenas', look_at_scene: 'Revisando una escena',
    reorder_scenes: 'Ordenando escenas', delete_scene: 'Quitando una escena', save_style: 'Guardando un estilo', export_video: 'Exportando'
  }
  return map[name] ?? name
}

export async function runTool(def: ToolDef, args: any, ctx: ToolContext): Promise<Result> {
  try {
    const res = await def.run(args, ctx)
    return typeof res === 'string' ? text(res) : res
  } catch (err: any) {
    return { content: [{ type: 'text', text: err.message ?? String(err) }], isError: true }
  }
}
