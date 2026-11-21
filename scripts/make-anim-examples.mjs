// Genera el video de ejemplo de cada formato animado a partir de su plantilla, con voz de borrador.
// Uso: node scripts/make-anim-examples.mjs <carpeta-de-trabajo> [formato...]
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [work, ...only] = process.argv.slice(2)
const formatsDir = resolve('resources/anim/formats')
const ids = only.length ? only : readdirSync(formatsDir)
const ff = resolve('node_modules/ffmpeg-static/ffmpeg')
const data = join(resolve(work), 'data-ejemplos')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3958 })
for (const id of ids) {
  const project = await rpc('projects.create', `Ejemplo ${id}`, { formatId: 'reel' })
  const results = await rpc('anim.useTemplate', project.id, id, true)
  const failed = results.filter((r) => !r.ok)
  if (failed.length) throw new Error(`${id}: ${failed.map((r) => r.message).join(' | ')}`)
  const full = join(resolve(work), `${id}-completo.mp4`)
  await rpc('export.to', project.id, 'social', full)
  const p = await rpc('projects.open', project.id)
  const duration = p.tracks[0].clips.reduce((s, c) => s + c.duration, 0)
  const out = join(formatsDir, id, 'example.mp4')
  execFileSync(ff, ['-y', '-loglevel', 'error', '-i', full, '-vf', 'scale=540:-2', '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', out])
  // La portada sale del segundo que define el formato (posterAt): el momento con más contenido en pantalla.
  const posterAt = JSON.parse(readFileSync(join(formatsDir, id, 'format.json'), 'utf8')).posterAt ?? duration * 0.35
  execFileSync(ff, ['-y', '-loglevel', 'error', '-ss', String(posterAt), '-i', out, '-frames:v', '1', '-q:v', '4', join(formatsDir, id, 'example.jpg')])
  writeFileSync(join(formatsDir, id, 'example.json'), JSON.stringify({ width: 540, height: 960, duration: +duration.toFixed(2) }, null, 2) + '\n')
  console.log(`${id}: ${duration.toFixed(1)} s`)
}
await app.close()
