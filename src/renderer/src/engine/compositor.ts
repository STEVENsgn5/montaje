// Compositor único: el mismo código dibuja la vista previa, los fotogramas para Claude y la exportación.
import { colorAt, ease, fadeAlpha, kenBurnsAt, layersAt, paginateCaptions, reframeAt, transformAt, type CaptionPage, type VisualLayer } from '@shared/timeline'
import type { CaptionClip, CaptionStyle, ColorGrade, ImageClip, Mask, Project, TextClip, Transform, VideoClip } from '@shared/types'

export interface FrameImage { image: CanvasImageSource; width: number; height: number }

export interface Sources {
  frame(layer: VisualLayer): FrameImage | null
  image(assetId: string): FrameImage | null
  matte(matteId: string, sourceTime: number): FrameImage | null
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

interface Placement { x: number; y: number; rotation: number; scale: number; dx: number; dy: number; dw: number; dh: number }

const fontFamily = (font: string) => (font === 'system-ui' ? '-apple-system, "SF Pro Display", system-ui' : `"${font}", -apple-system, system-ui`)

const colorFilter = (c?: ColorGrade): string => {
  if (!c) return 'none'
  const parts: string[] = []
  const bright = c.brightness * 2 ** (c.exposure ?? 0)
  if (Math.abs(bright - 1) > 1e-4) parts.push(`brightness(${bright})`)
  if (c.contrast !== 1) parts.push(`contrast(${c.contrast})`)
  if (c.saturation !== 1) parts.push(`saturate(${c.saturation})`)
  return parts.join(' ') || 'none'
}

export class Compositor {
  private scratch: OffscreenCanvas
  private scratchCtx: OffscreenCanvasRenderingContext2D
  private pages = new WeakMap<CaptionWordsKey, CaptionPage[]>()

  constructor(public ctx: Ctx, public W: number, public H: number) {
    this.scratch = new OffscreenCanvas(W, H)
    this.scratchCtx = this.scratch.getContext('2d')!
  }

  resize(W: number, H: number) {
    this.W = W
    this.H = H
    this.scratch.width = W
    this.scratch.height = H
  }

  draw(project: Project, t: number, sources: Sources, layers: VisualLayer[] = layersAt(project, t)) {
    const { ctx, W, H } = this
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.filter = 'none'
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, W, H)
    for (const layer of layers) {
      const clip = layer.clip
      if (clip.type === 'video' || clip.type === 'image') this.drawVisual(project, layer, clip, sources)
      else if (clip.type === 'text') this.drawText(clip, layer.local)
      else if (clip.type === 'captions') this.drawCaptions(clip, layer.local)
    }
  }

  private place(src: FrameImage, clip: VideoClip | ImageClip, tr: Transform, layer: VisualLayer): Placement {
    const { W, H } = this
    const sw = src.width
    const sh = src.height
    const base = tr.fit === 'contain' ? Math.min(W / sw, H / sh) : Math.max(W / sw, H / sh)
    let dw = sw * base
    let dh = sh * base
    let offX = 0
    let offY = 0
    let scale = tr.scale
    let x = tr.x
    let y = tr.y
    if (clip.type === 'video') {
      const rf = reframeAt(clip, layer.sourceTime)
      if (rf) {
        dw *= rf.zoom
        dh *= rf.zoom
        // Coloca el foco al centro sin dejar bordes vacíos.
        offX = Math.max(-(dw - W) / 2, Math.min((dw - W) / 2, (0.5 - rf.cx) * dw))
        offY = Math.max(-(dh - H) / 2, Math.min((dh - H) / 2, (0.5 - rf.cy) * dh))
      }
    } else if (clip.kenBurns) {
      const kb = kenBurnsAt(clip, layer.local)
      scale *= kb.scale
      x += kb.x
      y += kb.y
    }
    const trans = layer.transition
    if (trans?.type === 'slide_left') x += 1 - trans.p
    if (trans?.type === 'slide_up') y += 1 - trans.p
    if (trans?.type === 'zoom') scale *= 1.18 - 0.18 * trans.p
    return { x: W / 2 + x * W, y: H / 2 + y * H, rotation: (tr.rotation * Math.PI) / 180, scale, dx: -dw / 2 + offX, dy: -dh / 2 + offY, dw, dh }
  }

  private blit(ctx: Ctx, image: CanvasImageSource, p: Placement) {
    ctx.save()
    ctx.translate(p.x, p.y)
    if (p.rotation) ctx.rotate(p.rotation)
    if (p.scale !== 1) ctx.scale(p.scale, p.scale)
    ctx.drawImage(image, p.dx, p.dy, p.dw, p.dh)
    ctx.restore()
  }

  private drawVisual(project: Project, layer: VisualLayer, clip: VideoClip | ImageClip, sources: Sources) {
    const src = clip.type === 'video' ? sources.frame(layer) : sources.image(clip.assetId)
    if (!src) return
    const { ctx, W, H } = this
    const tr = transformAt(clip.transform, layer.local)
    const place = this.place(src, clip, tr, layer)
    const trans = layer.transition
    let alpha = tr.opacity * (layer.tail ? 1 : fadeAlpha(clip, layer.local))
    if (trans && (trans.type === 'fade' || trans.type === 'zoom')) alpha *= trans.p
    if (alpha <= 0) return

    const grade = colorAt(clip, layer.local)
    const filter = colorFilter(grade)
    const tone = Math.abs(grade?.highlights ?? 0) > 1e-3 || Math.abs(grade?.shadows ?? 0) > 1e-3
    const tint = (grade?.temperature ?? 0) !== 0 || (grade?.vignette ?? 0) > 0
    const needsLayer = !!clip.mask || tint || tone || trans?.type === 'wipe'

    if (!needsLayer) {
      ctx.globalAlpha = alpha
      ctx.filter = filter
      this.blit(ctx, src.image, place)
      ctx.filter = 'none'
      ctx.globalAlpha = 1
      return
    }

    const lc = this.scratchCtx
    lc.setTransform(1, 0, 0, 1, 0, 0)
    lc.globalCompositeOperation = 'source-over'
    lc.globalAlpha = 1
    lc.filter = 'none'
    lc.clearRect(0, 0, W, H)
    lc.filter = filter
    this.blit(lc, src.image, place)
    lc.filter = 'none'
    if (tone) this.applyTone(lc, grade!)
    this.applyTint(lc, grade)

    const matte = clip.mask?.type === 'matte' ? clip.mask : null
    if (matte && matte.effect !== 'cutout') {
      // El fondo modificado va directo al lienzo; la persona nítida se dibuja encima.
      const px = Math.max(1, (matte.effect === 'blur_background' ? 0.03 * matte.amount : 0) * Math.min(W, H))
      ctx.globalAlpha = alpha
      ctx.filter = matte.effect === 'blur_background'
        ? `blur(${px}px) ${filter === 'none' ? '' : filter}`.trim()
        : `brightness(${Math.max(0.05, 1 - matte.amount)}) ${filter === 'none' ? '' : filter}`.trim()
      this.blit(ctx, src.image, place)
      ctx.filter = 'none'
      ctx.globalAlpha = 1
    }
    if (clip.mask) this.applyMask(lc, clip.mask, project, layer, place, sources)
    if (trans?.type === 'wipe') {
      lc.globalCompositeOperation = 'destination-in'
      lc.fillStyle = '#000'
      lc.fillRect(0, 0, W * trans.p, H)
      lc.globalCompositeOperation = 'source-over'
    }
    ctx.globalAlpha = alpha
    ctx.drawImage(this.scratch, 0, 0)
    ctx.globalAlpha = 1
  }

  /** Altas luces y sombras: desplazamiento aditivo según la luminancia (conserva el tono y la saturación de origen). */
  private applyTone(lc: Ctx, c: ColorGrade) {
    const hl = c.highlights ?? 0
    const sh = c.shadows ?? 0
    const { W, H } = this
    const img = lc.getImageData(0, 0, W, H)
    const d = img.data
    // Tabla por luminancia (0..255) -> desplazamiento en 0..255
    const lut = new Float32Array(256)
    for (let i = 0; i < 256; i++) {
      const y = i / 255
      const wHi = y * y * (3 - 2 * y) * y // pesa más en lo claro
      const wLo = (1 - y) * (1 - y) * (1 - y)
      lut[i] = (hl * 0.5 * wHi + sh * 0.4 * wLo) * 255
    }
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue
      const y = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) >> 8
      const o = lut[y]
      const r = d[i] + o, g = d[i + 1] + o, b = d[i + 2] + o
      d[i] = r < 0 ? 0 : r > 255 ? 255 : r
      d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g
      d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b
    }
    lc.putImageData(img, 0, 0)
  }

  private applyTint(lc: Ctx, c?: ColorGrade) {
    if (!c) return
    const { W, H } = this
    lc.globalCompositeOperation = 'source-atop'
    if (c.temperature) {
      lc.globalAlpha = Math.min(0.28, Math.abs(c.temperature) * 0.28)
      lc.fillStyle = c.temperature > 0 ? '#ff9a3c' : '#3c8cff'
      lc.fillRect(0, 0, W, H)
      lc.globalAlpha = 1
    }
    if (c.vignette > 0) {
      const g = lc.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) / 2)
      g.addColorStop(0, 'rgba(0,0,0,0)')
      g.addColorStop(1, `rgba(0,0,0,${Math.min(0.95, c.vignette)})`)
      lc.fillStyle = g
      lc.fillRect(0, 0, W, H)
    }
    lc.globalCompositeOperation = 'source-over'
  }

  private applyMask(lc: Ctx, mask: Mask, _project: Project, layer: VisualLayer, place: Placement, sources: Sources) {
    const { W, H } = this
    if (mask.type === 'shape') {
      lc.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in'
      lc.filter = mask.feather > 0 ? `blur(${mask.feather * Math.min(W, H)}px)` : 'none'
      lc.fillStyle = '#000'
      lc.beginPath()
      if (mask.shape === 'ellipse') lc.ellipse((mask.x + mask.w / 2) * W, (mask.y + mask.h / 2) * H, (mask.w / 2) * W, (mask.h / 2) * H, 0, 0, Math.PI * 2)
      else lc.rect(mask.x * W, mask.y * H, mask.w * W, mask.h * H)
      lc.fill()
      lc.filter = 'none'
      lc.globalCompositeOperation = 'source-over'
      return
    }
    const matte = sources.matte(mask.matteId, layer.sourceTime)
    if (!matte) return
    lc.globalCompositeOperation = mask.invert ? 'destination-out' : 'destination-in'
    lc.filter = mask.feather > 0 ? `blur(${(mask.feather * H) / 1080}px)` : 'none'
    this.blit(lc, matte.image, place)
    lc.filter = 'none'
    lc.globalCompositeOperation = 'source-over'
  }

  private wrap(ctx: Ctx, text: string, maxWidth: number): string[] {
    const lines: string[] = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const word of paragraph.split(/\s+/)) {
        const attempt = line ? `${line} ${word}` : word
        if (line && ctx.measureText(attempt).width > maxWidth) {
          lines.push(line)
          line = word
        } else line = attempt
      }
      lines.push(line)
    }
    return lines
  }

  private drawText(clip: TextClip, local: number) {
    const { ctx, W, H } = this
    const s = clip.style
    const px = s.size * H
    const inDur = 0.35
    const outDur = 0.25
    const pIn = Math.min(1, local / inDur)
    const pOut = s.animationOut === 'fade' ? Math.min(1, (clip.duration - local) / outDur) : 1
    let alpha = Math.max(0, pOut)
    let dy = 0
    let scale = 1
    if (s.animationIn === 'fade') alpha *= ease('easeOut', pIn)
    if (s.animationIn === 'up') { alpha *= ease('easeOut', pIn); dy = (1 - ease('easeOut', pIn)) * px * 0.7 }
    if (s.animationIn === 'pop') { alpha *= Math.min(1, pIn * 3); scale = 0.82 + 0.18 * ease('spring', pIn) }
    let content = s.uppercase ? clip.text.toUpperCase() : clip.text
    if (s.animationIn === 'typewriter') content = content.slice(0, Math.ceil(local / 0.035))

    ctx.save()
    ctx.font = `${s.weight} ${px}px ${fontFamily(s.font)}`
    ctx.letterSpacing = `${s.letterSpacing * px}px`
    ctx.textBaseline = 'middle'
    ctx.textAlign = s.align
    const lines = this.wrap(ctx, content, s.maxWidth * W)
    const lineHeight = px * 1.18
    const blockH = lines.length * lineHeight
    const ax = s.x * W
    const ay = s.y * H + dy
    ctx.translate(ax, ay)
    ctx.scale(scale, scale)
    ctx.globalAlpha = alpha
    if (s.background) {
      const widest = Math.max(...lines.map((l) => ctx.measureText(l).width))
      const pad = s.padding * px
      const left = s.align === 'center' ? -widest / 2 : s.align === 'right' ? -widest : 0
      ctx.fillStyle = s.background
      ctx.beginPath()
      ctx.roundRect(left - pad, -blockH / 2 - pad * 0.6, widest + pad * 2, blockH + pad * 1.2, s.radius * px)
      ctx.fill()
    }
    if (s.shadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.55)'
      ctx.shadowBlur = px * 0.22
      ctx.shadowOffsetY = px * 0.04
    }
    ctx.fillStyle = s.color
    lines.forEach((l, i) => ctx.fillText(l, 0, -blockH / 2 + lineHeight * (i + 0.5)))
    ctx.restore()
  }

  private captionPages(clip: CaptionClip): CaptionPage[] {
    const key = clip.words as unknown as CaptionWordsKey
    const cached = this.pages.get(key)
    const sig = `${clip.style.maxWords}|${clip.style.maxChars}`
    if (cached && (cached as any).sig === sig) return cached
    const pages = paginateCaptions(clip.words, clip.style)
    ;(pages as any).sig = sig
    this.pages.set(key, pages)
    return pages
  }

  private drawCaptions(clip: CaptionClip, local: number) {
    const pages = this.captionPages(clip)
    const page = pages.find((p) => local >= p.s && local < p.e)
    if (page) this.drawCaptionPage(page, clip.style, local)
  }

  private drawCaptionPage(page: CaptionPage, s: CaptionStyle, local: number) {
    const { ctx, W, H } = this
    const px = s.size * H
    ctx.save()
    ctx.font = `${s.weight} ${px}px ${fontFamily(s.font)}`
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    const space = ctx.measureText(' ').width
    const maxW = W * 0.84
    const words = page.words.map((w) => {
      const text = (s.uppercase ? w.text.toUpperCase() : w.text).replace(/(?<!\.)[.,;:]$/, '')
      return { ...w, text, width: ctx.measureText(text).width }
    })
    const lines: (typeof words)[] = []
    let current: typeof words = []
    let width = 0
    for (const w of words) {
      if (current.length && width + space + w.width > maxW) { lines.push(current); current = []; width = 0 }
      width += (current.length ? space : 0) + w.width
      current.push(w)
    }
    if (current.length) lines.push(current)

    const lineHeight = px * 1.2
    const entry = Math.min(1, (local - page.s) / 0.14)
    let scale = 1
    let alpha = 1
    if (s.animation === 'pop') { scale = 0.86 + 0.14 * ease('spring', entry); alpha = Math.min(1, entry * 2.5) }
    if (s.animation === 'fade') alpha = ease('easeOut', entry)

    const top = s.y * H - (lines.length * lineHeight) / 2 + lineHeight / 2
    ctx.translate(W / 2, s.y * H)
    ctx.scale(scale, scale)
    ctx.translate(-W / 2, -s.y * H)
    ctx.globalAlpha = alpha

    lines.forEach((line, li) => {
      const lineW = line.reduce((sum, w) => sum + w.width, 0) + space * (line.length - 1)
      let x = W / 2 - lineW / 2
      const y = top + li * lineHeight
      if (s.background) {
        const pad = px * 0.3
        ctx.save()
        ctx.fillStyle = s.background
        ctx.beginPath()
        ctx.roundRect(x - pad, y - lineHeight / 2 - pad * 0.1, lineW + pad * 2, lineHeight + pad * 0.2, px * 0.24)
        ctx.fill()
        ctx.restore()
      }
      for (const w of line) {
        const active = local >= w.s && local < w.e
        const spoken = local >= w.s
        const color = s.animation === 'karaoke' ? (spoken ? s.highlight : s.color) : active ? s.highlight : s.color
        ctx.save()
        if (active && s.animation === 'pop') {
          const pop = 1 + 0.1 * (1 - ease('easeOut', Math.min(1, (local - w.s) / 0.16)))
          ctx.translate(x + w.width / 2, y)
          ctx.scale(pop, pop)
          ctx.translate(-(x + w.width / 2), -y)
        }
        if (s.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.7)'
          ctx.shadowBlur = px * 0.28
          ctx.shadowOffsetY = px * 0.05
        }
        if (s.outline) {
          ctx.lineJoin = 'round'
          ctx.lineWidth = s.outline.width * px
          ctx.strokeStyle = s.outline.color
          ctx.strokeText(w.text, x, y)
        }
        ctx.fillStyle = color
        ctx.fillText(w.text, x, y)
        ctx.restore()
        x += w.width + space
      }
    })
    ctx.restore()
  }
}

type CaptionWordsKey = object

export const mediaUrl = (path: string) => `media://local${path.split('/').map(encodeURIComponent).join('/')}`
