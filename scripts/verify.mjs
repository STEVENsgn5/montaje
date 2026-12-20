// Verificación de extremo a extremo contra una instancia de prueba (RC_PORT, por defecto 9444) con datos aislados.
// Uso: MONTAJE_DATA=/tmp/rawcut-test/data MONTAJE_TEST=1 dist/mac-arm64/RawCut.app/Contents/MacOS/RawCut --remote-debugging-port=9444 &
//      node scripts/verify.mjs /ruta/a.mp4 /ruta/b.mp4   (a: mitad superior casi blanca y mitad inferior casi negra)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { rpc, done } from './rc.mjs'

const [A, B] = process.argv.slice(2)
const FF = new URL('../node_modules/ffmpeg-static/ffmpeg', import.meta.url).pathname
const OUT = '/tmp/rawcut-test/out'
mkdirSync(OUT, { recursive: true })
let fails = 0
const check = (name, ok, extra = '') => { console.log(`${ok ? 'OK  ' : 'FALLA'} ${name} ${extra}`); if (!ok) fails++ }

// luminancia 0..255 de un punto de un fotograma
const px = (file, t, x, y) => {
  const out = execFileSync(FF, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `crop=8:8:${x}:${y},scale=1:1,format=gray`, '-f', 'rawvideo', '-'])
  return out[0]
}

const health0 = await rpc('system.health')
check('system.health responde', health0.pid > 0 && typeof health0.eventLoopLagMs === 'number', JSON.stringify({ rss: health0.rssMB, lag: health0.maxEventLoopLagMs }))

const proj = await rpc('projects.create', 'verificación', { formatId: 'reel' })
const id = proj.id
await rpc('media.import', id, [A, B])
const p1 = await rpc('projects.open', id)
const [assetA, assetB] = [p1.assets.find((a) => a.path === A), p1.assets.find((a) => a.path === B)]
let p = await rpc('projects.apply', id, [
  { op: 'add_clip', args: { assetId: assetA.id, start: 0, in: 0, duration: 3 } },
  { op: 'add_clip', args: { assetId: assetB.id, start: 3, in: 1, duration: 3 } }
], 'montaje de prueba')
const [c1, c2] = p.tracks[0].clips.map((c) => c.id)

// ---- 1. Exportación base y con color ----
const base = `${OUT}/base.mp4`
const t0 = Date.now()
await rpc('export.to', id, 'social', base)
check('export base', existsSync(base) && statSync(base).size > 10000, `${Date.now() - t0} ms`)
const skyBase = px(base, 1, 540, 400), shadowBase = px(base, 1, 540, 1500)

await rpc('projects.apply', id, [{ op: 'set_color', args: { clipId: c1, highlights: -0.7, shadows: 0.6, exposure: 0 } }], 'recuperar altas luces y subir sombras')
const graded = `${OUT}/graded.mp4`
await rpc('export.to', id, 'social', graded)
const skyG = px(graded, 1, 540, 400), shadowG = px(graded, 1, 540, 1500)
check('altas luces: cielo quemado baja', skyG < skyBase - 25, `${skyBase} -> ${skyG}`)
check('sombras: interior oscuro sube', shadowG > shadowBase + 25, `${shadowBase} -> ${shadowG}`)

await rpc('projects.apply', id, [{ op: 'set_color', args: { clipId: c1, highlights: 0, shadows: 0, exposure: -1 } }], 'exposición -1 estop')
const expo = `${OUT}/expo.mp4`
await rpc('export.to', id, 'social', expo)
const skyE = px(expo, 1, 540, 400)
check('exposición -1 estop reduce a la mitad aprox.', skyE < skyBase * 0.62 && skyE > skyBase * 0.38, `${skyBase} -> ${skyE}`)

// keyframes: de neutro a -0.9 de altas luces a lo largo del clip
await rpc('projects.apply', id, [{ op: 'set_color', args: { clipId: c1, exposure: 0, keyframes: [{ t: 0, highlights: 0 }, { t: 2.5, highlights: -0.9 }] } }], 'altas luces animadas')
const kf = `${OUT}/kf.mp4`
await rpc('export.to', id, 'social', kf)
const k0 = px(kf, 0.1, 540, 400), k1 = px(kf, 2.4, 540, 400)
check('keyframes de color animan', k1 < k0 - 25, `${k0} -> ${k1}`)
await rpc('projects.apply', id, [{ op: 'set_color', args: { clipId: c1, keyframes: [] } }], 'quitar keyframes')

// ---- 2. Cola de exportaciones ----
await rpc('projects.apply', id, [{ op: 'add_transition', args: { clipId: c2, type: 'fade', duration: 1, anchor: 'center' } }], 'transición centrada en el beat')
const outs = [1, 2, 3].map((i) => `${OUT}/q${i}.mp4`)
const t1 = Date.now()
const results = await Promise.allSettled(outs.map((o) => rpc('export.to', id, 'social', o)))
check('3 exportaciones simultáneas se encadenan', results.every((r) => r.status === 'fulfilled') && outs.every((o) => existsSync(o) && statSync(o).size > 10000), `${Date.now() - t1} ms ${results.map((r) => r.status === 'rejected' ? r.reason.message : 'ok').join(' | ')}`)
const probe = (f) => { try { execFileSync(FF, ['-i', f], { stdio: 'pipe' }) } catch (e) { return String(e.stderr) } return '' }
const info = probe(outs[0])
check('export con audio y 6 s', /Duration: 00:00:0[56]\./.test(info) && /Audio: aac/.test(info), (info.match(/Duration: [\d:.]+/) || [''])[0])
// transición centrada: en t=2.75 (antes del corte a 3 s) ya hay mezcla con el clip B (testsrc2 tiene más variación que el plano)
// ---- 3. Errores claros ----
const empty = await rpc('projects.create', 'vacío', { formatId: 'reel' })
const err = await rpc('export.to', empty.id, 'social', `${OUT}/vacio.mp4`).then(() => null, (e) => e.message)
check('timeline vacío da error claro', !!err && /vacío/.test(err), err ?? '')
const s = await rpc('system.snapshot')
check('snapshot incluye exportQueue', typeof s.exportQueue === 'number', String(s.exportQueue))
const h = await rpc('system.health')
console.log('salud final', JSON.stringify({ rssMB: h.rssMB, maxLag: h.maxEventLoopLagMs, bloqueos: h.blockEvents }))
done()
console.log(fails ? `${fails} FALLAS` : 'TODO OK')
process.exit(fails ? 1 : 0)
