import { produce } from 'immer'
import { describe, expect, it } from 'vitest'
import { applyOps, createTracks, type Placement } from '../src/shared/ops'
import { findFormat } from '../src/shared/presets'
import { clipEnd, layersAt, paginateCaptions, projectDuration, refineWords, timelineWords, volumeAt } from '../src/shared/timeline'
import type { Asset, CaptionClip, OpCall, Project, VideoClip } from '../src/shared/types'
import { CAPTION_PRESETS } from '../src/shared/presets'

let counter = 0
const ctx = { id: () => `id${counter++}`, author: 'Prueba' }
const asset: Asset = { id: 'a1', kind: 'video', name: 'a.mp4', path: '/a.mp4', duration: 60, width: 1920, height: 1080, fps: 30, rotation: 0, hasAudio: true, origin: 'import', analysis: { status: 'ready' } }

function blank(): Project {
  return { id: 'p', name: 'p', createdAt: 0, updatedAt: 0, format: findFormat('reel'), recipe: { formatId: 'reel' }, assets: [asset], tracks: createTracks(ctx), mattes: [] }
}
const run = (p: Project, calls: OpCall[]) => produce(p, (d) => applyOps(d, calls, ctx))
const main = (p: Project) => p.tracks[0].clips as VideoClip[]

describe('cortes con arrastre', () => {
  const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 30 } }])

  it('divide el clip y mantiene la sincronía con el origen', () => {
    const p = run(base, [{ op: 'remove_ranges', args: { ranges: [{ s: 10, e: 12 }] } }])
    expect(projectDuration(p)).toBeCloseTo(28)
    const [left, right] = main(p)
    expect(clipEnd(left)).toBeCloseTo(10)
    expect(right.start).toBeCloseTo(10)
    expect(right.in).toBeCloseTo(12)
  })

  it('une rangos solapados y los aplica de atrás hacia adelante', () => {
    const p = run(base, [{ op: 'remove_ranges', args: { ranges: [{ s: 20, e: 25 }, { s: 5, e: 7 }, { s: 6, e: 8 }] } }])
    expect(projectDuration(p)).toBeCloseTo(22)
    expect(main(p).map((c) => +c.in.toFixed(2))).toEqual([0, 8, 25])
  })

  it('respeta la velocidad al mapear origen', () => {
    const fast = run(base, [{ op: 'set_speed', args: { clipId: main(base)[0].id, speed: 2 } }])
    expect(projectDuration(fast)).toBeCloseTo(15)
    const p = run(fast, [{ op: 'remove_ranges', args: { ranges: [{ s: 5, e: 6 }] } }])
    expect(main(p)[1].in).toBeCloseTo(12)
  })

  it('no toca pistas bloqueadas', () => {
    const withText = run(base, [{ op: 'add_text', args: { text: 'Hola', start: 20, duration: 2 } }])
    const textTrack = withText.tracks.find((t) => t.clips.some((c) => c.type === 'text'))!
    const locked = run(withText, [{ op: 'update_track', args: { trackId: textTrack.id, locked: true } }])
    const p = run(locked, [{ op: 'remove_ranges', args: { ranges: [{ s: 0, e: 10 }] } }])
    expect(p.tracks.find((t) => t.id === textTrack.id)!.clips[0].start).toBe(20)
  })
})

describe('subtítulos', () => {
  const words = [{ text: 'uno', s: 1, e: 1.5 }, { text: 'dos', s: 2, e: 2.5 }, { text: 'tres', s: 5, e: 5.5 }]
  const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 10 } }, { op: 'set_captions', args: { words, preset: 'impacto' } }])
  const caption = (p: Project) => p.tracks.flatMap((t) => t.clips).find((c) => c.type === 'captions') as CaptionClip

  it('quita las palabras cortadas y adelanta las siguientes', () => {
    const p = run(base, [{ op: 'remove_ranges', args: { ranges: [{ s: 1.8, e: 2.8 }] } }])
    const c = caption(p)
    expect(c.words.map((w) => w.text)).toEqual(['uno', 'tres'])
    expect(c.start + c.words[1].s).toBeCloseTo(4)
  })

  it('el bloque se cierra en cada fin de frase, aunque tenga una palabra', () => {
    const pages = paginateCaptions([{ text: 'artificial.', s: 0, e: 0.4 }, { text: 'lo', s: 0.5, e: 0.6 }, { text: 'primero', s: 0.6, e: 1 }], CAPTION_PRESETS.impacto)
    expect(pages.map((p) => p.words.length)).toEqual([1, 2])
  })
})

describe('transcripción', () => {
  it('ajusta palabras estiradas sobre un silencio', () => {
    const out = refineWords([{ w: 'todos.', s: 0.6, e: 1.08 }, { w: 'Hoy', s: 1.08, e: 2.7 }], [{ s: 0.72, e: 2.46 }])
    expect(out[0].e).toBeCloseTo(0.72)
    expect(out[1].s).toBeCloseTo(2.46)
  })

  it('lleva el origen al tiempo del corte', () => {
    const p = run(blank(), [{ op: 'assemble_sequence', args: { ranges: [{ assetId: 'a1', in: 10, out: 12 }, { assetId: 'a1', in: 0, out: 2 }] } }])
    const words = timelineWords(p, { a1: [{ w: 'a', s: 0.5, e: 0.9 }, { w: 'b', s: 5, e: 5.5 }, { w: 'c', s: 11, e: 11.5 }] })
    expect(words.map((w) => w.w)).toEqual(['c', 'a'])
    expect(words[0].s).toBeCloseTo(1)
    expect(words[1].s).toBeCloseTo(2.5)
  })
})

describe('capas y audio', () => {
  it('una transición mantiene el clip saliente debajo', () => {
    const base = run(blank(), [{ op: 'assemble_sequence', args: { ranges: [{ assetId: 'a1', in: 0, out: 5 }, { assetId: 'a1', in: 10, out: 15 }] } }])
    const p = run(base, [{ op: 'add_transition', args: { clipId: main(base)[1].id, type: 'fade', duration: 0.5 } }])
    const layers = layersAt(p, 5.2)
    expect(layers).toHaveLength(2)
    expect(layers[0].tail).toBe(true)
    expect(layers[0].sourceTime).toBeCloseTo(5.2)
    expect(layers[1].transition?.type).toBe('fade')
  })

  it('el volumen baja en los tramos atenuados', () => {
    const clip = { duration: 10, volume: 1, duck: [{ start: 2, end: 4, level: 0.5 }] }
    expect(volumeAt(clip, 3)).toBeCloseTo(0.5)
    expect(volumeAt(clip, 8)).toBeCloseTo(1)
  })

  it('rechaza trabajar fuera del material', () => {
    const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 10 } }])
    expect(() => run(base, [{ op: 'trim_clip', args: { clipId: main(base)[0].id, end: 90 } }])).toThrow(/material/)
  })
})

describe('atajos de CapCut', () => {
  it('pegar conserva la separación y busca pista libre', () => {
    const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 4 } }, { op: 'add_text', args: { text: 'Hola', start: 1, duration: 2 } }])
    const clips = base.tracks.flatMap((t) => t.clips.map((c) => ({ ...c, trackId: t.id })))
    const p = run(base, [{ op: 'paste_clips', args: { clips, start: 2 } }])
    const all = p.tracks.flatMap((t) => t.clips)
    expect(all).toHaveLength(4)
    const pastedText = all.filter((c) => c.type === 'text').sort((a, b) => a.start - b.start)[1]
    expect(pastedText.start).toBeCloseTo(3)
    expect(new Set(all.map((c) => c.id)).size).toBe(4)
  })

  it('un clip desactivado no se ve ni aporta palabras', () => {
    const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 10 } }])
    const off = run(base, [{ op: 'update_clip', args: { clipId: main(base)[0].id, patch: { disabled: true } } }])
    expect(layersAt(off, 2)).toHaveLength(0)
    expect(timelineWords(off, { a1: [{ w: 'hola', s: 1, e: 1.5 }] })).toHaveLength(0)
  })
})

describe('videos animados', () => {
  const sceneAsset = (id: string, duration: number): Asset => ({ ...asset, id, duration, sceneId: id, origin: 'generated' })
  const withScenes = () => produce(blank(), (d) => {
    d.assets.push(sceneAsset('v1', 4), sceneAsset('v2', 6))
    applyOps(d, [
      { op: 'set_animation', args: { formatId: 'explicativo-2d', voice: false } },
      { op: 'upsert_scene', args: { scene: { id: 'a', title: 'Uno', narration: '', status: 'ready', assetId: 'v1' } } },
      { op: 'upsert_scene', args: { scene: { id: 'b', title: 'Dos', narration: '', status: 'ready', assetId: 'v2' } } },
      { op: 'assemble_animation', args: {} }
    ], ctx)
  })

  it('arma las escenas en orden, una tras otra', () => {
    const p = withScenes()
    expect(main(p).map((c) => [c.assetId, c.start])).toEqual([['v1', 0], ['v2', 4]])
  })

  it('reordenar y volver a armar cambia el orden del video', () => {
    const p = run(withScenes(), [{ op: 'reorder_scenes', args: { order: ['b', 'a'] } }, { op: 'assemble_animation', args: {} }])
    expect(main(p).map((c) => [c.assetId, c.start])).toEqual([['v2', 0], ['v1', 6]])
  })

  it('una escena sin grabar no entra al video', () => {
    const p = run(withScenes(), [{ op: 'upsert_scene', args: { scene: { id: 'a', status: 'draft' } } }, { op: 'assemble_animation', args: {} }])
    expect(main(p).map((c) => c.assetId)).toEqual(['v2'])
  })
})

describe('add_clip en una pista ocupada', () => {
  const place = (start: number) => {
    const placed: Placement[] = []
    const base = run(blank(), [{ op: 'add_clip', args: { assetId: 'a1', duration: 4.5 } }])
    const [principal, overlay] = base.tracks
    const p = produce(base, (d) => applyOps(d, [{ op: 'add_clip', args: { assetId: 'a1', trackId: principal.id, start, duration: 3 } }], { ...ctx, placed }))
    return { p, principal, overlay, placed }
  }

  it('lo pasa a otra pista y dice cuál, con su id', () => {
    const { p, principal, overlay, placed } = place(3.5)
    expect(placed).toHaveLength(1)
    expect(placed[0]).toMatchObject({ trackId: overlay.id, trackName: 'Superposición', requestedTrackId: principal.id, requestedTrackName: 'Principal' })
    expect(p.tracks[1].clips[0].id).toBe(placed[0].clipId)
  })

  it('si cabe, queda en la pista pedida', () => {
    const { principal, placed } = place(4.5)
    expect(placed[0].trackId).toBe(principal.id)
    expect(placed[0].requestedTrackId).toBeUndefined()
  })
})
