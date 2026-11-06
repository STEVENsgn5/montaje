// Motor oculto: renderiza fotogramas exactos y exporta sin depender de la ventana visible.
import { ALL_FORMATS, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, StreamTarget, UrlSource } from 'mediabunny'
import { layersAt, type VisualLayer } from '@shared/timeline'
import type { ExportPreset, Project, VideoClip } from '@shared/types'
import { Compositor, mediaUrl, type FrameImage, type Sources } from './compositor'

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

class OfflineSources {
  private inputs = new Map<string, { input: Input; sink: CanvasSink }>()
  private images = new Map<string, FrameImage>()
  private mattes = new Map<string, FrameImage>()
  /** Fotogramas ya decodificados para el instante actual, por clip. */
  current = new Map<string, FrameImage>()

  constructor(private project: Project) {}

  async sink(assetId: string): Promise<CanvasSink | null> {
    const cached = this.inputs.get(assetId)
    if (cached) return cached.sink
    const asset = this.project.assets.find((a) => a.id === assetId)
    if (!asset) return null
    const input = new Input({ source: new UrlSource(mediaUrl(asset.path)), formats: ALL_FORMATS })
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const sink = new CanvasSink(track, { poolSize: 2 })
    this.inputs.set(assetId, { input, sink })
    return sink
  }

  async image(assetId: string): Promise<FrameImage | null> {
    const cached = this.images.get(assetId)
    if (cached) return cached
    const asset = this.project.assets.find((a) => a.id === assetId)
    if (!asset) return null
    const blob = await (await fetch(mediaUrl(asset.path))).blob()
    const bmp = await createImageBitmap(blob)
    const frame = { image: bmp, width: bmp.width, height: bmp.height }
    this.images.set(assetId, frame)
    return frame
  }

  async prepareMatte(matteId: string, sourceTime: number) {
    const matte = this.project.mattes.find((m) => m.id === matteId)
    if (!matte) return
    const index = Math.max(0, Math.min(matte.frames - 1, Math.round((sourceTime - matte.start) * matte.fps)))
    const key = `${matteId}:${index}`
    if (this.mattes.has(key)) return
    const blob = await (await fetch(mediaUrl(`${matte.dir}/${String(index).padStart(6, '0')}.png`))).blob()
    const bmp = await createImageBitmap(blob)
    if (this.mattes.size > 24) {
      for (const [k, v] of this.mattes) {
        ;(v.image as ImageBitmap).close()
        this.mattes.delete(k)
        break
      }
    }
    this.mattes.set(key, { image: bmp, width: matte.width, height: matte.height })
  }

  /** Prepara lo no-video de un instante: imágenes y máscaras. */
  async prepareStatics(layers: VisualLayer[]) {
    for (const l of layers) {
      const c = l.clip
      if (c.type === 'image') await this.image(c.assetId)
      if ((c.type === 'video' || c.type === 'image') && c.mask?.type === 'matte') await this.prepareMatte(c.mask.matteId, l.sourceTime)
    }
  }

  sources: Sources = {
    frame: (layer) => this.current.get(layer.clip.id) ?? null,
    image: (assetId) => this.images.get(assetId) ?? null,
    matte: (matteId, sourceTime) => {
      const matte = this.project.mattes.find((m) => m.id === matteId)
      if (!matte) return null
      const index = Math.max(0, Math.min(matte.frames - 1, Math.round((sourceTime - matte.start) * matte.fps)))
      return this.mattes.get(`${matteId}:${index}`) ?? null
    }
  }

  dispose() {
    for (const { input } of this.inputs.values()) input.dispose()
    for (const f of this.images.values()) (f.image as ImageBitmap).close()
    for (const f of this.mattes.values()) (f.image as ImageBitmap).close()
  }
}

const clampSource = (project: Project, clip: VideoClip, t: number) => {
  const asset = project.assets.find((a) => a.id === clip.assetId)
  return Math.max(0, Math.min(t, (asset?.duration ?? t) - 0.01))
}

async function renderSheet({ project, times, width }: { project: Project; times: number[]; width: number }): Promise<Uint8Array> {
  const aspect = project.format.height / project.format.width
  const W = even(width)
  const H = even(width * aspect)
  const cols = aspect > 1 ? Math.min(6, times.length) : Math.min(4, times.length)
  const rows = Math.ceil(times.length / cols)
  const sheet = new OffscreenCanvas(W * cols, H * rows)
  const sheetCtx = sheet.getContext('2d')!
  const frame = new OffscreenCanvas(W, H)
  const compositor = new Compositor(frame.getContext('2d')!, W, H)
  const sources = new OfflineSources(project)
  try {
    for (let i = 0; i < times.length; i++) {
      const t = times[i]
      const layers = layersAt(project, t)
      await sources.prepareStatics(layers)
      sources.current.clear()
      for (const l of layers) {
        if (l.clip.type !== 'video') continue
        const sink = await sources.sink(l.clip.assetId)
        const wrapped = await sink?.getCanvas(clampSource(project, l.clip, l.sourceTime))
        if (wrapped) {
          // Copia el cuadro: el decodificador reutiliza sus lienzos.
          const copy = new OffscreenCanvas(wrapped.canvas.width, wrapped.canvas.height)
          copy.getContext('2d')!.drawImage(wrapped.canvas as CanvasImageSource, 0, 0)
          sources.current.set(l.clip.id, { image: copy, width: copy.width, height: copy.height })
        }
      }
      compositor.draw(project, t, sources.sources, layers)
      const x = (i % cols) * W
      const y = Math.floor(i / cols) * H
      sheetCtx.drawImage(frame, x, y)
      const stamp = `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`
      sheetCtx.font = '600 13px -apple-system, system-ui'
      const tw = sheetCtx.measureText(stamp).width
      sheetCtx.fillStyle = 'rgba(0,0,0,0.7)'
      sheetCtx.fillRect(x + 4, y + H - 24, tw + 10, 20)
      sheetCtx.fillStyle = '#fff'
      sheetCtx.fillText(stamp, x + 9, y + H - 9)
    }
  } finally {
    sources.dispose()
  }
  const blob = await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.72 })
  return new Uint8Array(await blob.arrayBuffer())
}

async function exportVideo(id: string, { project, preset, path, duration }: { project: Project; preset: ExportPreset; path: string; duration: number }) {
  const engine = window.montaje.engine
  const W = even(project.format.width * preset.scale)
  const H = even(project.format.height * preset.scale)
  const fps = project.format.fps
  const canvas = new OffscreenCanvas(W, H)
  const compositor = new Compositor(canvas.getContext('2d', { alpha: false })!, W, H)
  const sources = new OfflineSources(project)
  const handle: string = await engine.open(path)

  const target = new StreamTarget(new WritableStream({
    async write(chunk: { type: 'write'; data: Uint8Array; position: number }) {
      await engine.write(handle, chunk.position, chunk.data)
    }
  }), { chunked: true })
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target })
  const videoSource = new CanvasSource(canvas, { codec: 'avc', bitrate: preset.bitrate })
  output.addVideoTrack(videoSource, { frameRate: fps })
  await output.start()

  const frames = Math.max(1, Math.ceil(duration * fps))

  // Primero se calcula qué instantes de origen necesita cada clip: permite decodificar en orden, sin saltos.
  const needs = new Map<string, { clip: VideoClip; times: number[] }>()
  for (let i = 0; i < frames; i++) {
    for (const l of layersAt(project, i / fps)) {
      if (l.clip.type !== 'video') continue
      const entry = needs.get(l.clip.id) ?? { clip: l.clip, times: [] }
      entry.times.push(clampSource(project, l.clip, l.sourceTime))
      needs.set(l.clip.id, entry)
    }
  }

  const decoders = new Map<string, AsyncGenerator<any>>()
  try {
    for (let i = 0; i < frames; i++) {
      const t = i / fps
      const layers = layersAt(project, t)
      await sources.prepareStatics(layers)
      sources.current.clear()
      for (const l of layers) {
        if (l.clip.type !== 'video') continue
        let decoder = decoders.get(l.clip.id)
        if (!decoder) {
          const sink = await sources.sink(l.clip.assetId)
          if (!sink) continue
          decoder = sink.canvasesAtTimestamps(needs.get(l.clip.id)!.times)
          decoders.set(l.clip.id, decoder)
        }
        const next = await decoder.next()
        if (!next.done && next.value) {
          const c = next.value.canvas as OffscreenCanvas
          sources.current.set(l.clip.id, { image: c, width: c.width, height: c.height })
        }
      }
      compositor.draw(project, t, sources.sources, layers)
      await videoSource.add(t, 1 / fps)
      if (i % 5 === 0) engine.progress(id, i / frames)
      // Libera decodificadores de clips que ya pasaron.
      for (const [clipId, gen] of decoders) {
        const clip = needs.get(clipId)!.clip
        if (clip.start + clip.duration + 1 < t) {
          void gen.return(undefined)
          decoders.delete(clipId)
        }
      }
    }
    videoSource.close()
    await output.finalize()
  } finally {
    for (const gen of decoders.values()) void gen.return(undefined)
    sources.dispose()
    await engine.close(handle)
  }
}

export function startEngineHost() {
  const engine = window.montaje.engine
  engine.onRequest(async ({ id, kind, payload }) => {
    try {
      if (kind === 'sheet') engine.reply(id, await renderSheet(payload))
      else if (kind === 'export') {
        await exportVideo(id, payload)
        engine.reply(id, true)
      } else throw new Error(`Trabajo desconocido: ${kind}`)
    } catch (err: any) {
      engine.reply(id, null, err?.message ?? String(err))
    }
  })
  engine.ready()
}
