// Comprueba los videos de ejemplo de los estilos: tarjetas, hoja, selectores y estilos aprendidos.
// Uso: node scripts/e2e-styles.mjs <video> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [video, out] = process.argv.slice(2)
const data = join(out, 'data-styles')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
app.process().stderr?.on('data', (d) => { const t = String(d); if (/error|exception|fatal|crash|Invalid state/i.test(t) && !/mcp|ADDRINUSE/i.test(t)) console.log('[proceso principal]', t.slice(0, 500)) })
app.on('close', () => console.log('[la app se cerró]'))
const win = await app.firstWindow()
win.on('crash', () => console.log('[el renderer falló]'))
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3957 })
const check = (name, ok, detail = '') => console.log(`${ok ? 'OK ' : 'FALLA'} ${name} ${detail}`)
// Con la ventana tapada Chromium puede pausar videos sin sonido, así que se espera un poco antes de fallar.
const playing = async (loc) => {
  for (let i = 0; i < 20; i++) {
    if (await loc.evaluate((v) => !v.paused && v.currentTime > 0 && v.readyState >= 2)) return true
    await win.waitForTimeout(200)
  }
  return false
}

await win.click('.sidebar nav button:nth-child(2)')
await win.waitForSelector('.style-card')
await win.waitForTimeout(500)
const styles = await rpc('library.styles')
check('los 5 estilos traen demo', styles.filter((s) => s.examples?.some((e) => e.kind === 'demo' && existsSync(e.path))).length === 5)
check('las tarjetas muestran video', (await win.locator('.style-card video').count()) === 5)
const firstVideo = win.locator('.style-card video').first()
const paused0 = await firstVideo.evaluate((v) => v.paused)
// Se comprueba enseguida: el cursor físico del Mac puede generar un mouseleave en la ventana de prueba.
await win.locator('.style-card .style-cover').first().hover()
check('pasar el cursor reproduce', paused0 && await playing(firstVideo))
await win.screenshot({ path: join(out, '60-estilos.png') })
await win.mouse.move(5, 5)
await win.waitForTimeout(250)
check('al salir se detiene', await firstVideo.evaluate((v) => v.paused))

// Pasar el cursor muchas veces cancela lecturas en curso; la app debe seguir viva y sin errores.
const covers = win.locator('.style-card .style-cover')
for (let i = 0; i < 40; i++) {
  await covers.nth(i % 5).hover({ timeout: 3000 }).catch(() => undefined)
  await win.waitForTimeout(40)
}
await win.mouse.move(5, 5)
check('40 pasadas rápidas del cursor', (await win.locator('.style-card video').count()) === 5, `${errors.length} errores`)

await win.locator('.style-card').first().click()
await win.waitForSelector('.example-stage video')
await win.waitForTimeout(700)
const stage = win.locator('.example-stage video')
check('la hoja tiene reproductor con controles y sonido', await stage.evaluate((v) => v.controls && !v.muted))
check('dice claramente que es un demo', (await win.textContent('.example-side p')).includes('El estilo no salió de este video'))
await stage.evaluate((v) => v.play())
await win.waitForTimeout(800)
check('el reproductor avanza', await playing(stage))
await stage.evaluate((v) => v.pause())
await win.screenshot({ path: join(out, '61-hoja.png') })
await win.keyboard.press('Escape')

const id = styles[0].id
let next = await rpc('library.addStyleExample', id, video, 'reference')
const reference = next.examples.at(-1)
check('añadir referencia', reference.kind === 'reference' && existsSync(reference.path), `${reference.width}×${reference.height}, ${reference.duration.toFixed(1)} s`)
await win.reload()
await win.waitForSelector('.home')
await win.click('.sidebar nav button:nth-child(2)')
await win.waitForSelector('.style-card')
await win.waitForTimeout(300)
const badges = await win.locator('.example-badge').allTextContents()
check('la referencia va primero en la tarjeta', badges.includes('Referencia'), badges.join(', '))
const copy = await rpc('library.duplicateStyle', id)
const copied = (await rpc('library.styles')).find((s) => s.id === copy.id)
check('duplicar conserva los videos', copied.examples.length === 2 && copied.examples.every((e) => existsSync(e.path)))
next = await rpc('library.removeStyleExample', id, reference.id)
check('quitar borra el archivo', !existsSync(reference.path) && next.examples.length === 1)
const badImage = await rpc('library.addStyleExample', id, resolve('resources/icon.png'), 'reference').then(() => null, (e) => e.message)
check('una imagen se rechaza con un mensaje claro', /no es un video/.test(badImage ?? ''), badImage?.split(': ').pop())

// Estilo aprendido: el video de origen queda guardado
const project = await rpc('projects.create', 'Referencia de prueba', { formatId: 'reel', styleId: id })
const [asset] = await rpc('media.import', project.id, [video])
await rpc('projects.open', project.id)
let rpcId = 1
const tool = async (name, args = {}) => (await (await fetch('http://127.0.0.1:3957/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } }) })).json()).result
const params = { targetShot: 4, removeSilences: true, silenceMin: 0.4, padding: 0.08, removeFillers: true, zoomEvery: 0, zoomAmount: 1.1, brollEvery: 0, brollPrompt: '', transition: 'cut', musicMood: '', musicLevel: 0 }
const learned = await tool('save_style', { name: 'Reel dinámico', description: 'Aprendido', skill: '# Prueba', referenceAssetIds: [asset.id], params })
console.log('   ', learned.content[0].text)
const all = await rpc('library.styles')
const newStyle = all.find((s) => s.description === 'Aprendido')
check('el estilo aprendido guarda su video de origen', newStyle?.examples?.[0]?.kind === 'reference' && newStyle.examples[0].source === asset.name, newStyle?.examples?.[0]?.source)
check('un nombre repetido no sobrescribe otro estilo', all.find((s) => s.id === 'reel-dinamico')?.description !== 'Aprendido', newStyle?.id)
const sheet = await tool('look_at_style_examples', { styleId: newStyle.id, count: 4 })
check('Claude puede mirar los ejemplos', sheet.content.some((c) => c.type === 'image'), sheet.content.find((c) => c.type === 'text')?.text.slice(0, 60))

// Selectores
await win.reload()
await win.waitForSelector('.home')
await win.click('.page-head .btn.primary')
await win.waitForSelector('.style-chooser')
const tileVideo = win.locator('.style-tile video').first()
await win.locator('.style-tile:has(video)').first().hover()
check('nuevo proyecto: elegir estilo viendo el video', await playing(tileVideo), `${await win.locator('.style-tile').count()} opciones`)
await win.waitForTimeout(150)
await win.screenshot({ path: join(out, '62-nuevo.png') })
await win.keyboard.press('Escape')
await win.click('.project-card:not(.new-card)')
await win.waitForSelector('.editor')
await win.waitForTimeout(500)
await win.click('.recipe-chips .picker:nth-child(1) .chip')
await win.locator('.menu button:has-text("Clip de podcast")').hover()
await win.waitForSelector('.menu-preview video')
await win.waitForTimeout(900)
check('panel de Claude: vista previa al elegir estilo', await playing(win.locator('.menu-preview video')))
await win.screenshot({ path: join(out, '63-panel.png') })
console.log('errores de consola:', errors.length ? errors.slice(0, 6) : 'ninguno')
console.log('demos en carpeta:', readdirSync(join(data, 'library/styles/reel-dinamico/examples')).join(', '))
await app.close()
