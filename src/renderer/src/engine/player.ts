// Vista previa en tiempo real: sincroniza elementos de video con el reloj y dibuja con el compositor.
import { clipEnd, layersAt, projectDuration, sourceTimeOf, volumeAt, type VisualLayer } from '@shared/timeline'
import type { AudioClip, Project, VideoClip } from '@shared/types'
import { Compositor, mediaUrl, type FrameImage, type Sources } from './compositor'

const POOL_LIMIT = 8

export class Player {
  time = 0
  playing = false
  /** Velocidad de reproducción con J/K/L: negativa reproduce hacia atrás. */
  rate = 1
  project: Project | null = null
  private compositor: Compositor | null = null
  private canvas: HTMLCanvasElement | null = null
  private videos = new Map<string, HTMLVideoElement>()
  private audios = new Map<string, HTMLAudioElement>()
  private images = new Map<string, FrameImage | 'loading'>()
  private mattes = new Map<string, FrameImage | 'loading'>()
  private dirty = true
  private raf = 0
  private clockStart = 0
  private timeAtStart = 0
  private timeListeners = new Set<(t: number) => void>()
  private stateListeners = new Set<() => void>()

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d', { alpha: false })!
    this.compositor = new Compositor(ctx, canvas.width, canvas.height)
    this.dirty = true
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.loop)
  }

  detach() {
    cancelAnimationFrame(this.raf)
    this.pause()
    this.compositor = null
    this.canvas = null
    for (const v of this.videos.values()) { v.pause(); v.removeAttribute('src'); v.load() }
    for (const a of this.audios.values()) { a.pause(); a.removeAttribute('src'); a.load() }
    this.videos.clear()
    this.audios.clear()
    this.images.clear()
    for (const m of this.mattes.values()) if (m !== 'loading') (m.image as ImageBitmap).close?.()
    this.mattes.clear()
  }

  resize(w: number, h: number) {
    if (!this.canvas || !this.compositor) return
    if (this.canvas.width === w && this.canvas.height === h) return
    this.canvas.width = w
    this.canvas.height = h
    this.compositor.resize(w, h)
    this.dirty = true
  }

  setProject(p: Project) {
    const previous = this.project
    if (previous) {
      for (const asset of p.assets) {
        const old = previous.assets.find((a) => a.id === asset.id)
        if (!old || old.path === asset.path) continue
        for (const track of previous.tracks) for (const clip of track.clips) {
          if ((clip as VideoClip).assetId !== asset.id) continue
          const el = this.videos.get(clip.id)
          if (el) { el.pause(); el.removeAttribute('src'); el.load(); this.videos.delete(clip.id) }
        }
        this.images.delete(asset.id)
      }
    }
    this.project = p
    const duration = projectDuration(p)
    if (this.time > duration) this.time = duration
    this.dirty = true
  }

  onTime(fn: (t: number) => void) { this.timeListeners.add(fn); return () => { this.timeListeners.delete(fn) } }
  onState(fn: () => void) { this.stateListeners.add(fn); return () => { this.stateListeners.delete(fn) } }
  private emitTime() { this.timeListeners.forEach((fn) => fn(this.time)) }
  private emitState() { this.stateListeners.forEach((fn) => fn()) }

  duration() { return this.project ? projectDuration(this.project) : 0 }

  seek(t: number) {
    this.time = Math.max(0, Math.min(t, this.duration()))
    if (this.playing) { this.clockStart = performance.now(); this.timeAtStart = this.time }
    this.dirty = true
    this.emitTime()
  }

  play() {
    if (this.playing || !this.project) return
    if (this.rate > 0 && this.time >= this.duration() - 0.02) this.time = 0
    this.playing = true
    this.clockStart = performance.now()
    this.timeAtStart = this.time
    this.emitState()
  }

  pause() {
    this.rate = 1
    if (!this.playing) return
    this.playing = false
    for (const v of this.videos.values()) v.pause()
    for (const a of this.audios.values()) a.pause()
    this.dirty = true
    this.emitState()
  }

  toggle() { if (this.playing) this.pause(); else { this.rate = 1; this.play() } }

  /** J y L: cada pulsación dobla la velocidad en esa dirección, como en CapCut. */
  shuttle(direction: 1 | -1) {
    const same = this.playing && Math.sign(this.rate) === direction
    const rate = same ? Math.max(-4, Math.min(4, this.rate * 2)) : direction
    if (this.playing) this.pause()
    this.rate = rate
    this.play()
    this.emitState()
  }

  private videoFor(clip: VideoClip): HTMLVideoElement | null {
    let el = this.videos.get(clip.id)
    if (el) return el
    const asset = this.project?.assets.find((a) => a.id === clip.assetId)
    if (!asset) return null
    if (this.videos.size >= POOL_LIMIT) this.evict()
    el = document.createElement('video')
    el.crossOrigin = 'anonymous'
    el.preload = 'auto'
    el.playsInline = true
    el.muted = true
    el.src = mediaUrl(asset.path)
    el.currentTime = clip.in
    el.addEventListener('seeked', () => { this.dirty = true })
    el.addEventListener('loadeddata', () => { this.dirty = true })
    this.videos.set(clip.id, el)
    return el
  }

  private evict() {
    const live = new Set(this.project ? layersAt(this.project, this.time).map((l) => l.clip.id) : [])
    for (const [id, el] of this.videos) {
      if (live.has(id) || !el.paused) continue
      el.removeAttribute('src')
      el.load()
      this.videos.delete(id)
      if (this.videos.size < POOL_LIMIT) return
    }
  }

  private audioFor(clip: AudioClip): HTMLAudioElement | null {
    let el = this.audios.get(clip.id)
    if (el) return el
    const asset = this.project?.assets.find((a) => a.id === clip.assetId)
    if (!asset) return null
    el = new Audio(mediaUrl(asset.path))
    el.preload = 'auto'
    el.crossOrigin = 'anonymous'
    this.audios.set(clip.id, el)
    return el
  }

  private sync(layers: VisualLayer[]) {
    const p = this.project!
    const t = this.time
    const liveVideo = new Set<string>()
    for (const layer of layers) {
      const clip = layer.clip
      if (clip.type !== 'video') continue
      const el = this.videoFor(clip)
      if (!el) continue
      liveVideo.add(clip.id)
      const asset = p.assets.find((a) => a.id === clip.assetId)
      const target = Math.min(layer.sourceTime, Math.max(0, (asset?.duration ?? layer.sourceTime) - 0.02))
      const track = p.tracks.find((x) => x.id === layer.trackId)
      const volume = layer.tail || track?.muted ? 0 : volumeAt(clip, layer.local)
      el.volume = Math.min(1, volume)
      el.muted = volume <= 0 || !this.playing || this.rate < 0
      if (this.playing && this.rate > 0) {
        el.playbackRate = clip.speed * this.rate
        if (el.paused) {
          if (Math.abs(el.currentTime - target) > 0.04) el.currentTime = target
          void el.play().catch(() => undefined)
        } else if (Math.abs(el.currentTime - target) > 0.25) {
          el.currentTime = target
        }
      } else {
        el.pause()
        if (Math.abs(el.currentTime - target) > 1 / 90) el.currentTime = target
      }
    }
    for (const [id, el] of this.videos) if (!liveVideo.has(id) && !el.paused) el.pause()

    // Deja listos los clips que vienen para que el corte no se note.
    if (this.playing) {
      for (const track of p.tracks) {
        if (track.hidden || track.kind !== 'video') continue
        for (const clip of track.clips) {
          if (clip.type !== 'video' || clip.start <= t || clip.start > t + 1.5 || liveVideo.has(clip.id)) continue
          const el = this.videoFor(clip)
          if (el && el.paused && Math.abs(el.currentTime - clip.in) > 0.05) el.currentTime = clip.in
        }
      }
    }

    const liveAudio = new Set<string>()
    for (const track of p.tracks) {
      if (track.kind !== 'audio') continue
      for (const clip of track.clips) {
        if (clip.type !== 'audio' || clip.disabled || t < clip.start || t >= clipEnd(clip)) continue
        const el = this.audioFor(clip)
        if (!el) continue
        liveAudio.add(clip.id)
        const local = t - clip.start
        const target = sourceTimeOf(clip, t)
        el.volume = Math.min(1, track.muted ? 0 : volumeAt(clip, local))
        el.playbackRate = clip.speed * Math.max(1, this.rate)
        if (this.playing && this.rate > 0) {
          if (el.paused) { el.currentTime = target; void el.play().catch(() => undefined) }
          else if (Math.abs(el.currentTime - target) > 0.25) el.currentTime = target
        } else el.pause()
      }
    }
    for (const [id, el] of this.audios) if (!liveAudio.has(id) && !el.paused) el.pause()
  }

  private sources: Sources = {
    frame: (layer) => {
      const el = this.videos.get(layer.clip.id)
      if (!el || el.readyState < 2) return null
      return { image: el, width: el.videoWidth, height: el.videoHeight }
    },
    image: (assetId) => {
      const cached = this.images.get(assetId)
      if (cached === 'loading') return null
      if (cached) return cached
      const asset = this.project?.assets.find((a) => a.id === assetId)
      if (!asset) return null
      this.images.set(assetId, 'loading')
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => { this.images.set(assetId, { image: img, width: img.naturalWidth, height: img.naturalHeight }); this.dirty = true }
      img.onerror = () => this.images.delete(assetId)
      img.src = mediaUrl(asset.path)
      return null
    },
    matte: (matteId, sourceTime) => {
      const matte = this.project?.mattes.find((m) => m.id === matteId)
      if (!matte) return null
      const index = Math.max(0, Math.min(matte.frames - 1, Math.round((sourceTime - matte.start) * matte.fps)))
      for (let i = 1; i <= 4; i++) this.loadMatte(matte.id, matte.dir, Math.min(matte.frames - 1, index + i), matte.width, matte.height)
      const exact = this.loadMatte(matte.id, matte.dir, index, matte.width, matte.height)
      if (exact) return exact
      for (let d = 1; d < 8; d++) {
        const near = this.mattes.get(`${matte.id}:${index - d}`)
        if (near && near !== 'loading') return near
      }
      return null
    }
  }

  private loadMatte(id: string, dir: string, index: number, width: number, height: number): FrameImage | null {
    const key = `${id}:${index}`
    const cached = this.mattes.get(key)
    if (cached === 'loading') return null
    if (cached) return cached
    this.mattes.set(key, 'loading')
    if (this.mattes.size > 160) {
      for (const [k, v] of this.mattes) {
        if (v === 'loading') continue
        ;(v.image as ImageBitmap).close?.()
        this.mattes.delete(k)
        if (this.mattes.size <= 120) break
      }
    }
    void fetch(mediaUrl(`${dir}/${String(index).padStart(6, '0')}.png`)).then((r) => r.blob()).then(createImageBitmap).then((bmp) => {
      this.mattes.set(key, { image: bmp, width, height })
      this.dirty = true
    }).catch(() => this.mattes.delete(key))
    return null
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop)
    const p = this.project
    if (!p || !this.compositor) return
    if (this.playing) {
      this.time = this.timeAtStart + ((now - this.clockStart) / 1000) * this.rate
      const duration = this.duration()
      if (this.time >= duration) {
        this.time = duration
        this.pause()
      } else if (this.time <= 0) {
        this.time = 0
        this.pause()
      }
      this.dirty = true
      this.emitTime()
    }
    const layers = layersAt(p, this.time)
    this.sync(layers)
    if (!this.dirty) return
    // Si un video aún no está listo se conserva el último cuadro: evita destellos negros.
    const waiting = layers.some((l) => {
      if (l.clip.type !== 'video') return false
      const el = this.videos.get(l.clip.id)
      return !el || el.readyState < 2
    })
    if (waiting && this.playing) return
    this.compositor.draw(p, this.time, this.sources, layers)
    if (!waiting && !this.playing) this.dirty = this.anySeeking(layers)
  }

  private anySeeking(layers: VisualLayer[]): boolean {
    return layers.some((l) => l.clip.type === 'video' && this.videos.get(l.clip.id)?.seeking)
  }
}

export const player = new Player()
