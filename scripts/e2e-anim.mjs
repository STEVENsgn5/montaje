// Renderiza la plantilla de un formato animado y deja una hoja de fotogramas del resultado.
// Uso: node scripts/e2e-anim.mjs <formato> <carpeta-de-salida> [reel|youtube|square] [voz: si|no]
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [formatId, out, aspect = 'reel', voice = 'si'] = process.argv.slice(2)
const data = join(out, `data-anim-${formatId}`)
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
app.process().stderr?.on('data', (d) => { const t = String(d); if (/error|exception/i.test(t) && !/EADDRINUSE|OpenH264/.test(t)) process.stderr.write(`[principal] ${t}`) })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3958 })
const project = await rpc('projects.create', `Animado ${formatId}`, { formatId: aspect })
const t0 = Date.now()
const results = await rpc('anim.useTemplate', project.id, formatId, voice === 'si')
console.log(`render ${((Date.now() - t0) / 1000).toFixed(1)} s`)
for (const r of results) console.log(`  ${r.ok ? 'OK ' : 'FALLA'} ${r.message.slice(0, 300)}`)
const p = await rpc('projects.open', project.id)
const main = p.tracks[0].clips
console.log(`timeline: ${main.length} escenas, ${main.reduce((s, c) => s + c.duration, 0).toFixed(1)} s · voz: ${(p.tracks.find((t) => t.name === 'Voz')?.clips.length) ?? 0}`)
const video = join(out, `anim-${formatId}-${aspect}.mp4`)
await rpc('export.to', project.id, 'social', video)
const total = main.reduce((s, c) => s + c.duration, 0)
const ff = resolve('node_modules/ffmpeg-static/ffmpeg')
const n = 8
const frames = Array.from({ length: n }, (_, i) => ((total * (i + 0.5)) / n).toFixed(2))
const w = p.format.width > p.format.height ? 320 : 170
execFileSync(ff, ['-y', '-loglevel', 'error', ...frames.flatMap((t) => ['-ss', t, '-i', video]), '-filter_complex', `${frames.map((_, i) => `[${i}:v]scale=${w}:-2,trim=end_frame=1[f${i}]`).join(';')};${frames.map((_, i) => `[f${i}]`).join('')}xstack=inputs=${n}:layout=${frames.map((_, i) => `${i % 4 === 0 ? '0' : Array.from({ length: i % 4 }, (_, k) => `w${k}`).join('+')}_${i < 4 ? '0' : 'h0'}`).join('|')}`, '-frames:v', '1', join(out, `hoja-${formatId}-${aspect}.jpg`)])
writeFileSync(join(out, `anim-${formatId}.json`), JSON.stringify({ project: project.id, total, data }))
await app.close()
