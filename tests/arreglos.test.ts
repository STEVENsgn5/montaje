import { produce } from 'immer'
import { describe, expect, it, vi } from 'vitest'
import { applyOps, createTracks } from '../src/shared/ops'
import { findFormat } from '../src/shared/presets'
import { colorAt, layersAt, transitionWindow } from '../src/shared/timeline'
import type { Asset, OpCall, Project, VideoClip } from '../src/shared/types'

vi.mock('electron', () => ({ app: {}, BrowserWindow: class {}, ipcMain: { on() {}, handle() {} } }))
vi.mock('../src/main/windows', () => ({ loadRenderer() {} }))
vi.mock('../src/main/store', () => ({ getProject() { throw new Error('no') } }))
vi.mock('../src/main/paths', () => ({ ffmpegPath: () => 'ffmpeg', projectPath: () => '/tmp/x', shortId: () => 'x' }))

let counter = 0
const ctx = { id: () => `id${counter++}`, author: 'Prueba' }
const asset: Asset = { id: 'a1', kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 60, width: 1920, height: 1080, fps: 30, rotation: 0, hasAudio: true, origin: 'import', analysis: { status: 'ready' } }
const blank = (): Project => ({ id: 'p', name: 'p', createdAt: 0, updatedAt: 0, format: findFormat('reel'), recipe: { formatId: 'reel' }, assets: [asset], tracks: createTracks(ctx), mattes: [] })
const run = (p: Project, calls: OpCall[]) => produce(p, (d) => applyOps(d, calls, ctx))
const clips = (p: Project) => p.tracks[0].clips as VideoClip[]
const two = () => run(blank(), [
  { op: 'add_clip', args: { assetId: 'a1', in: 10, duration: 5 } },
  { op: 'add_clip', args: { assetId: 'a1', in: 20, duration: 5 } }
])

describe('set_color ampliado', () => {
  const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', in: 0, duration: 4 } }])
  const id = clips(base)[0].id
  it('guarda exposición, altas luces y sombras sin tocar lo demás', () => {
    const p = run(base, [{ op: 'set_color', args: { clipId: id, exposure: -0.5, highlights: -0.6, shadows: 0.4 } }])
    expect(clips(p)[0].color).toMatchObject({ exposure: -0.5, highlights: -0.6, shadows: 0.4, brightness: 1, contrast: 1, saturation: 1 })
  })
  it('rechaza valores fuera de rango o no numéricos', () => {
    expect(() => run(base, [{ op: 'set_color', args: { clipId: id, highlights: 3 } }])).toThrow(/highlights/)
    expect(() => run(base, [{ op: 'set_color', args: { clipId: id, exposure: 'mucho' } }])).toThrow(/exposure/)
  })
  it('anima por keyframes y los interpola', () => {
    const p = run(base, [{ op: 'set_color', args: { clipId: id, keyframes: [{ t: 0, highlights: 0 }, { t: 2, highlights: -0.8 }] } }])
    const c = clips(p)[0]
    expect(colorAt(c, 0)?.highlights).toBeCloseTo(0)
    expect(colorAt(c, 1)?.highlights).toBeCloseTo(-0.4)
    expect(colorAt(c, 9)?.highlights).toBeCloseTo(-0.8)
    expect(colorAt(c, 1)?.contrast).toBe(1)
    const cleared = run(p, [{ op: 'set_color', args: { clipId: id, keyframes: [] } }])
    expect(clips(cleared)[0].colorKeyframes).toBeUndefined()
  })
  it('rechaza keyframes inválidos', () => {
    expect(() => run(base, [{ op: 'set_color', args: { clipId: id, keyframes: [null] } }])).toThrow()
    expect(() => run(base, [{ op: 'set_color', args: { clipId: id, keyframes: [{ t: -1, shadows: 0.1 }] } }])).toThrow()
  })
})

describe('transiciones y fundidos', () => {
  it('start: comportamiento de siempre', () => {
    const b = two()
    const p = run(b, [{ op: 'add_transition', args: { clipId: clips(b)[1].id, type: 'fade', duration: 1 } }])
    const second = clips(p)[1]
    expect(transitionWindow(second)).toEqual({ pre: 0, post: 1 })
    expect(layersAt(p, 4.9).length).toBe(1)
    expect(layersAt(p, 5.5).length).toBe(2)
    expect(layersAt(p, 6.5).length).toBe(1)
  })
  it('center: el entrante aparece antes del corte y el saliente sigue después', () => {
    const base = two()
    const p = run(base, [{ op: 'add_transition', args: { clipId: clips(base)[1].id, type: 'fade', duration: 1, anchor: 'center' } }])
    expect(transitionWindow(clips(p)[1])).toEqual({ pre: 0.5, post: 0.5 })
    expect(layersAt(p, 4.4).length).toBe(1)
    expect(layersAt(p, 4.75).length).toBe(2)
    const at = layersAt(p, 5.25)
    expect(at.length).toBe(2)
    expect(at[1].transition?.p).toBeGreaterThan(0.5)
    expect(layersAt(p, 5.6).length).toBe(1)
  })
  it('end: termina exactamente en el corte', () => {
    const base = two()
    const p = run(base, [{ op: 'add_transition', args: { clipId: clips(base)[1].id, type: 'fade', duration: 1, anchor: 'end' } }])
    expect(layersAt(p, 4.5).length).toBe(2)
    expect(layersAt(p, 5.01).length).toBe(1)
  })
  it('valida tipo y duración', () => {
    const base = two()
    const id = clips(base)[1].id
    expect(() => run(base, [{ op: 'add_transition', args: { clipId: id, type: 'giro' } }])).toThrow(/desconocida/)
    expect(() => run(base, [{ op: 'add_transition', args: { clipId: id, type: 'fade', duration: -1 } }])).toThrow()
  })
})

describe('audio por clip', () => {
  const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', in: 0, duration: 4 } }])
  const id = clips(base)[0].id
  it('valida volumen y fundidos', () => {
    expect(() => run(base, [{ op: 'set_audio', args: { clipId: id, volume: -1 } }])).toThrow(/volume/)
    expect(() => run(base, [{ op: 'set_audio', args: { clipId: id, audioFadeOut: 99 } }])).toThrow(/duración/)
    expect(clips(run(base, [{ op: 'set_audio', args: { clipId: id, volume: 0.5, audioFadeIn: 1 } }]))[0].volume).toBe(0.5)
  })
  it('add_clip rechaza tiempos negativos', () => {
    expect(() => run(base, [{ op: 'add_clip', args: { assetId: 'a1', start: -5, duration: 1 } }])).toThrow(/start/)
  })
  it('el grafo de audio funde en los cortes y cruza con la transición', async () => {
    const { buildAudioGraph } = await import('../src/main/engine')
    const b = two()
    const p = run(b, [{ op: 'add_transition', args: { clipId: clips(b)[1].id, type: 'fade', duration: 1, anchor: 'center' } }])
    const g = buildAudioGraph(p).graph
    const lines = g.split(';\n')
    expect(lines[0]).toContain('afade=t=out:st=4.500:d=1.000') // saliente: 5 s + 0.5 de cola, funde 1 s
    expect(lines[0]).toContain('atrim=start=10.0000:end=15.5000')
    expect(lines[1]).toContain('atrim=start=19.5000:end=25.0000')
    expect(lines[1]).toContain('afade=t=in:st=0:d=1.000')
    expect(lines[1]).toContain('adelay=4500')
    expect(buildAudioGraph(two()).graph).toContain('afade=t=in:st=0:d=0.008')
  })
})
