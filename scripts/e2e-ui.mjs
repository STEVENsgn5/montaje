// Prueba máscaras, texto detrás de la persona, imagen, música, deshacer y la interfaz.
// Uso: node scripts/e2e-ui.mjs <video-con-persona> <video-con-voz> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [personVideo, voiceVideo, out] = process.argv.slice(2)
const data = join(out, 'data-ui')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.waitForSelector('.home')
const rpc = (method, ...args) => win.evaluate(([m, a]) => window.montaje.rpc(m, ...a), [method, args])
// Otro puerto: en el 3950 puede estar corriendo tu app real.
await rpc('settings.update', { mcpPort: 3957 })
await win.waitForTimeout(400)

await win.click('.sidebar nav button:nth-child(2)')
await win.waitForSelector('.style-card')
await win.waitForTimeout(250)
await win.screenshot({ path: join(out, '20-estilos.png') })
await win.click('.style-card')
await win.waitForSelector('.sheet')
await win.waitForTimeout(450)
await win.screenshot({ path: join(out, '21-estilo-hoja.png') })
await win.keyboard.press('Escape')
await win.click('.sidebar nav button:nth-child(3)')
await win.waitForSelector('.brand-card')
await win.click('.sidebar nav button:nth-child(1)')
await win.click('.page-head .btn.primary')
await win.waitForSelector('.format-grid')
await win.waitForTimeout(450)
await win.screenshot({ path: join(out, '22-nuevo.png') })
await win.keyboard.press('Escape')

const project = await rpc('projects.create', 'Prueba de máscaras', { formatId: 'reel' })
await rpc('media.import', project.id, [personVideo, voiceVideo, resolve('resources/icon.png')])
await rpc('projects.open', project.id)
for (let i = 0; i < 240; i++) {
  const assets = (await rpc('projects.open', project.id)).assets
  if (assets.every((a) => ['ready', 'error'].includes(a.analysis.status) || a.kind === 'image')) break
  await win.waitForTimeout(500)
}
let p = await rpc('projects.open', project.id)
const person = p.assets[0], voice = p.assets[1], image = p.assets[2]

let id = 1
async function tool(name, args = {}) {
  const res = await fetch('http://127.0.0.1:3957/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: id++, method: 'tools/call', params: { name, arguments: args } }) })
  const r = (await res.json()).result
  const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join(' ')
  console.log(`▶ ${name}: ${r.isError ? 'ERROR ' : ''}${text.slice(0, 220)}`)
  return r
}
const clipIn = await tool('add_clip', { assetId: person.id })
const clipId = clipIn.content[0].text.match(/Clip (\S+?)\./)[1]
const matte = await tool('generate_matte', { clipId, mode: 'person' })
const matteId = matte.content[0].text.match(/matteId=(\S+?) /)[1]
const sheets = {}
const look = async (key, times) => {
  const r = await tool('look_at_timeline', { times })
  const img = r.content.find((c) => c.type === 'image')
  if (img) writeFileSync(join(out, `30-${key}.jpg`), Buffer.from(img.data, 'base64'))
}
await tool('apply_matte_effect', { clipId, matteId, effect: 'blur_background', amount: 0.8 })
await look('desenfoque', [1])
await tool('apply_matte_effect', { clipId, matteId, effect: 'dim_background', amount: 0.75 })
await look('oscuro', [1])
await tool('clear_mask', { clipId })
await tool('text_behind_subject', { clipId, matteId, text: 'DETRÁS', style: { size: 0.16, y: 0.3, color: '#FFD60A' } })
await look('detras', [1])
await tool('set_shape_mask', { clipId, shape: 'ellipse', x: 0.1, y: 0.15, w: 0.8, h: 0.6, feather: 0.04 })
await tool('insert_image', { assetId: image.id, start: 0.5, duration: 1.5, scale: 0.3, x: 0.3, y: -0.35 })
await look('forma', [1.2])
await tool('generate_image', { prompt: 'prueba' })
await tool('add_music', { assetId: (await rpc('projects.open', project.id)).assets[1].id })
await tool('add_clip', { assetId: voice.id, start: 3, duration: 14 })
p = await rpc('projects.open', project.id)
const before = p.tracks.reduce((m, t) => t.clips.reduce((x, c) => Math.max(x, c.start + c.duration), m), 0)
await tool('remove_ranges', { ranges: [{ s: 5, e: 8 }] })
await rpc('projects.undo', project.id)
p = await rpc('projects.open', project.id)
const after = p.tracks.reduce((m, t) => t.clips.reduce((x, c) => Math.max(x, c.start + c.duration), m), 0)
console.log('deshacer devuelve la duración:', before.toFixed(2), after.toFixed(2))

await win.reload()
await win.waitForSelector('.home')
await win.waitForTimeout(300)
await win.click('.project-card:not(.new-card)')
await win.waitForSelector('.editor')
await win.waitForTimeout(1200)
await win.click('.tl-clip.video')
await win.click('.pane.right .pane-head button:has-text("Propiedades")')
await win.waitForSelector('.inspector')
await win.waitForTimeout(500)
await win.screenshot({ path: join(out, '23-inspector.png') })
await win.click('.lib-tabs button:has-text("Subtítulos")')
await win.click('button:has-text("Editar por texto")')
await win.waitForSelector('.transcript-text')
await win.waitForTimeout(300)
const words = await win.$$('.word')
await words[2].click()
await win.waitForTimeout(200)
await win.screenshot({ path: join(out, '24-transcripcion.png') })
const durBefore = await win.textContent('.tl-duration')
await win.click('.transcript-bar .btn')
await win.waitForTimeout(600)
console.log('cortar desde transcripción:', durBefore, '→', await win.textContent('.tl-duration'))
await win.click('.pane.right .pane-head button:has-text("Historial")')
await win.waitForTimeout(200)
console.log('entradas de historial:', (await win.$$('.history-row')).length)
await win.click('.btn.primary:has-text("Exportar")')
await win.waitForSelector('.option-list')
await win.keyboard.press('Escape')
console.log('errores de consola:', errors.length ? errors.slice(0, 6) : 'ninguno')
await app.close()
