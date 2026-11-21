// Flujo de video animado desde la interfaz y herramientas del animador (sin Claude).
// Uso: node scripts/e2e-anim-ui.mjs <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [out] = process.argv.slice(2)
const data = join(out, 'data-anim-ui')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3958 })
let failures = 0
const check = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'OK ' : 'FALLA'} ${name} ${detail}`) }

await win.click('.sidebar nav button:has-text("Animaciones")')
await win.waitForSelector('.anim-cover')
check('galería de animaciones con video de ejemplo', (await win.locator('.anim-cover video').count()) === 4)
await win.screenshot({ path: join(out, '80-animaciones.png') })
await win.locator('.style-card:has-text("Pizarra") .anim-start').click()
await win.waitForSelector('.anim-chooser')
check('la hoja abre en modo animado con el formato elegido', await win.locator('.anim-chooser .style-tile.on:has-text("Pizarra")').count() === 1)
await win.click('.anim-chooser .style-tile:has-text("Explicativo 2D")')
await win.click('.pill:has-text("Horizontal 16:9")')
await win.screenshot({ path: join(out, '81-nuevo-animado.png') })
await win.click('button:has-text("Usar la plantilla")')
await win.waitForSelector('.editor')
await win.waitForSelector('.scene-list')
check('el editor abre en la pestaña Escenas', await win.locator('.lib-tabs button.on:has-text("Escenas")').count() === 1)
for (let i = 0; i < 120; i++) {
  if ((await win.locator('.scene-status.ready').count()) === 3) break
  await win.waitForTimeout(500)
}
const id = (await rpc('projects.list'))[0].id
let p = await rpc('projects.open', id)
check('las 3 escenas se graban en 16:9', p.animation.scenes.every((s) => s.status === 'ready') && p.assets.filter((a) => a.sceneId && a.kind === 'video').every((a) => a.width === 1920), p.assets.filter((a) => a.kind === 'video').map((a) => `${a.width}x${a.height}`).join(' '))
check('la línea de tiempo tiene las escenas y la voz', p.tracks[0].clips.length === 3 && (p.tracks.find((t) => t.name === 'Voz')?.clips.length ?? 0) === 3)
check('Medios no se llena con los renders', (await win.locator('.lib-tabs button:has-text("Medios")').click(), await win.waitForTimeout(200), await win.locator('.asset').count()) === 0)
await win.click('.lib-tabs button:has-text("Escenas")')
await win.waitForTimeout(500)
await win.screenshot({ path: join(out, '82-escenas.png') })

let rid = 1
const tool = async (name, args = {}) => (await (await fetch('http://127.0.0.1:3958/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: rid++, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
const textOf = (r) => r.content.filter((c) => c.type === 'text').map((c) => c.text).join(' ')
const guide = await tool('read_format_guide')
check('guía del formato completa', /Reglas del entorno/.test(textOf(guide)) && /Kit\.pop/.test(textOf(guide)), `${textOf(guide).length} caracteres`)
const bad = await tool('write_scene', { title: 'Mala', narration: 'x', html: '<html><body><script>setTimeout(()=>{},1)</script></body></html>' })
check('rechaza una escena sin RawCut', bad.isError === true, textOf(bad).slice(0, 80))
const sceneA = p.animation.scenes[0]
const oldPath = p.assets.find((a) => a.id === sceneA.assetId).path
const broken = await tool('edit_scene', { sceneId: sceneA.id, find: "Kit.rise(tl, '#kicker', 0.15)", replace: "Kit.rise(tl, '#kicker', 0.15); noExiste()" })
check('edit_scene cambia el HTML', !broken.isError, textOf(broken).slice(0, 60))
const failed = await tool('render_scenes', { sceneIds: [sceneA.id] })
check('render_scenes devuelve el error de JavaScript', /ERROR.*noExiste/.test(textOf(failed)), textOf(failed).slice(0, 140))
await tool('edit_scene', { sceneId: sceneA.id, find: '; noExiste()', replace: '' })
await tool('update_scene', { sceneId: sceneA.id, narration: 'Hola. Esta es una prueba más corta.' })
const fixed = await tool('render_scenes', { sceneIds: [sceneA.id] })
p = await rpc('projects.open', id)
const newAsset = p.assets.find((a) => a.id === sceneA.assetId)
check('al corregir se vuelve a grabar con el mismo medio y archivo nuevo', /OK/.test(textOf(fixed)) && newAsset.path !== oldPath, textOf(fixed).slice(0, 80))
const look = await tool('look_at_scene', { sceneId: sceneA.id })
check('look_at_scene devuelve fotogramas', look.content.some((c) => c.type === 'image'))
await tool('reorder_scenes', { order: [p.animation.scenes[2].id, p.animation.scenes[0].id, p.animation.scenes[1].id] })
p = await rpc('projects.open', id)
check('reordenar mueve las escenas en la línea de tiempo', p.tracks[0].clips[0].assetId === p.animation.scenes[0].assetId && p.animation.scenes[0].title === 'Ejemplo')

await win.locator('.scene-row').first().locator('button:has-text("Cambiar")').click()
await win.waitForTimeout(300)
const draft = await win.inputValue('.composer textarea')
check('Cambiar abre Claude con la escena escrita', /En la escena 1 «Ejemplo»/.test(draft), draft.slice(0, 60))
console.log(`\n${failures ? `${failures} fallas` : 'todo bien'} · errores de consola: ${errors.length ? errors.slice(0, 4) : 'ninguno'}`)
await app.close()
