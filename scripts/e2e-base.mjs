// Prueba de extremo a extremo sin Claude: importa, analiza, edita con las herramientas MCP y exporta.
// Uso: node scripts/e2e-base.mjs <video> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { rmSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const [video, out] = process.argv.slice(2)
const data = join(out, 'data')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const errors = []
const win = await app.firstWindow()
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
win.on('pageerror', (e) => errors.push(String(e)))
await win.setViewportSize({ width: 1480, height: 920 }).catch(() => {})
await win.waitForSelector('.home')
await win.waitForTimeout(600)
await win.screenshot({ path: join(out, '01-home.png') })

const rpc = (method, ...args) => win.evaluate(([m, a]) => window.montaje.rpc(m, ...a), [method, args])
// Otro puerto: en el 3950 puede estar corriendo tu app real.
await rpc('settings.update', { mcpPort: 3957 })
const project = await rpc('projects.create', 'Prueba de reel', { formatId: 'reel', styleId: 'reel-dinamico', brandId: 'steven-sanguino' })
const [asset] = await rpc('media.import', project.id, [video])
console.log('importado', asset.id, asset.width, asset.height, asset.duration, asset.hasAudio)
await rpc('projects.open', project.id)
await win.evaluate(() => 0)
let state
for (let i = 0; i < 240; i++) {
  state = (await rpc('projects.open', project.id)).assets[0].analysis
  if (state.status === 'ready' || state.status === 'error') break
  await win.waitForTimeout(500)
}
console.log('análisis', JSON.stringify(state))

let rpcId = 1
async function tool(name, args = {}) {
  const res = await fetch('http://127.0.0.1:3957/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } })
  })
  const body = await res.json()
  const r = body.result ?? body.error
  const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n') || JSON.stringify(r).slice(0, 300)
  console.log(`\n▶ ${name} ${JSON.stringify(args).slice(0, 110)}\n${r.isError ? 'ERROR: ' : ''}${text.slice(0, 700)}`)
  return r
}
await rpc('projects.open', project.id)
await tool('get_overview')
await tool('get_transcript', { scope: 'source', assetId: asset.id })
await tool('find_in_transcript', { query: 'silencios', scope: 'source' })
await tool('find_retakes')
await tool('add_clip', { assetId: asset.id })
await tool('remove_filler_words', { dryRun: true })
await tool('remove_filler_words')
await tool('remove_silences', { minSilence: 0.4, padding: 0.08 })
await tool('get_transcript', { scope: 'timeline' })
const tl = await tool('get_timeline')
await tool('smart_reframe')
await tool('generate_captions', { preset: 'impacto' })
const timeline = (await rpc('projects.open', project.id))
const first = timeline.tracks[0].clips[0]
const second = timeline.tracks[0].clips[1]
await tool('add_zoom', { clipId: first.id, start: first.start + 0.2, end: first.start + first.duration - 0.1, amount: 1.2, style: 'punch' })
await tool('add_text', { text: 'Edita con IA', start: 0.2, duration: 2.5, style: { y: 0.2, size: 0.05 } })
if (second) await tool('add_transition', { clipId: second.id, type: 'fade', duration: 0.4 })
await tool('set_color', { all: true, contrast: 1.08, saturation: 1.1, vignette: 0.2 })
await tool('normalize_audio')
const sheet = await tool('look_at_timeline', { count: 6 })
const img = sheet.content?.find((c) => c.type === 'image')
if (img) (await import('node:fs')).writeFileSync(join(out, '03-sheet.jpg'), Buffer.from(img.data, 'base64'))

await win.evaluate(async (id) => { window.location.hash = '#home' ; return id }, project.id)
await win.reload()
await win.waitForSelector('.home')
await win.waitForTimeout(300)
await win.click('.project-card:not(.new-card)')
await win.waitForSelector('.editor')
await win.waitForTimeout(1500)
await win.evaluate(() => document.querySelector('.tl-ruler')?.dispatchEvent(new PointerEvent('pointerdown', { clientX: 500, bubbles: true })))
await win.waitForTimeout(900)
await win.screenshot({ path: join(out, '02-editor.png') })

// Reproducción en vivo: el reloj avanza y el lienzo cambia, incluso cruzando cortes.
const hash = () => win.evaluate(() => { const c = document.querySelector('.canvas-frame canvas'); const d = document.createElement('canvas'); d.width = 32; d.height = 56; d.getContext('2d').drawImage(c, 0, 0, 32, 56); return Array.from(d.getContext('2d').getImageData(0, 0, 32, 56).data).reduce((a, b) => (a * 31 + b) % 1000003, 7) })
const seen = new Set()
const t1 = await win.textContent('.timecode')
await win.click('.play-btn')
for (let i = 0; i < 12; i++) { await win.waitForTimeout(250); seen.add(await hash()) }
const states = await win.evaluate(() => [...document.querySelectorAll('video')].length)
console.log('reproducción:', t1, '→', await win.textContent('.timecode'), '· cuadros distintos', seen.size, 'de 12 · elementos de video', states)
await win.click('.play-btn')

const voz = join(dirname(video), 'voz.aiff')
const [music] = await rpc('media.import', project.id, [voz])
for (let i = 0; i < 40; i++) { if ((await rpc('projects.open', project.id)).assets.at(-1).analysis.status === 'ready') break; await win.waitForTimeout(250) }
await tool('add_music', { assetId: music.id, level: 0.3, duck: true })
await tool('normalize_audio')
const t0 = Date.now()
const exported = join(out, 'exportado.mp4')
await rpc('export.to', project.id, 'social', exported)
console.log('\nexportado en', ((Date.now() - t0) / 1000).toFixed(1), 's')
console.log('errores de consola:', errors.length ? errors.slice(0, 8) : 'ninguno')
await app.close()
