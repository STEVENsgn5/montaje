// Edición manual con mouse y teclado sobre el timeline, sin Claude.
// Uso: node scripts/e2e-manual.mjs <video> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [video, out] = process.argv.slice(2)
const data = join(out, 'data-manual')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
const errors = []
win.on('pageerror', (e) => errors.push(String(e)))
win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
const check = (name, ok, detail = '') => console.log(`${ok ? 'OK ' : 'FALLA'} ${name} ${detail}`)

await win.click('.page-head .btn.primary')
await win.fill('.sheet input', 'Creado desde la interfaz')
await win.click('.format-tile:has-text("YouTube")')
await win.click('.style-tile:has-text("Cinematográfico")')
await win.click('.sheet-foot .btn.primary')
await win.waitForSelector('.editor')
const id = (await rpc('projects.list'))[0].id
let p = await rpc('projects.open', id)
check('crear proyecto con formato y estilo', p.format.id === 'youtube' && p.recipe.styleId === 'cinematografico', `${p.format.id} ${p.recipe.styleId}`)

await rpc('media.import', id, [video])
for (let i = 0; i < 120; i++) { if ((await rpc('projects.open', id)).assets[0].analysis.status === 'ready') break; await win.waitForTimeout(300) }
await win.dblclick('.asset')
await win.waitForSelector('.tl-clip.video')
await win.waitForTimeout(500)
const clips = async () => (await rpc('projects.open', id)).tracks[0].clips
const box = () => win.locator('.tl-clip.video').first().boundingBox()
let c = await clips()
check('doble clic añade el medio', c.length === 1, `${c[0].duration.toFixed(1)} s`)

// Herramienta de corte
let b = await box()
await win.keyboard.press('b')
await win.mouse.click(b.x + b.width * 0.5, b.y + b.height / 2)
await win.waitForTimeout(300)
c = await clips()
check('la cuchilla divide', c.length === 2, c.map((x) => `${x.start.toFixed(1)}+${x.duration.toFixed(1)}`).join(' '))
await win.keyboard.press('a')

// Recortar por el borde derecho del primer clip
b = await box()
const before = c[0].duration
await win.mouse.move(b.x + b.width - 2, b.y + b.height / 2)
await win.mouse.down()
await win.mouse.move(b.x + b.width - 60, b.y + b.height / 2, { steps: 5 })
await win.mouse.up()
await win.waitForTimeout(300)
c = await clips()
check('recortar acorta el clip', c[0].duration < before - 0.1, `${before.toFixed(2)} → ${c[0].duration.toFixed(2)}`)

// Mover el segundo clip
const second = win.locator('.tl-clip.video').nth(1)
b = await second.boundingBox()
const startBefore = c[1].start
await win.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
await win.mouse.down()
await win.mouse.move(b.x + b.width / 2 + 90, b.y + b.height / 2, { steps: 6 })
await win.mouse.up()
await win.waitForTimeout(300)
c = await clips()
check('arrastrar mueve el clip', c[1].start > startBefore + 0.1, `${startBefore.toFixed(2)} → ${c[1].start.toFixed(2)}`)

// Deshacer con el botón y borrar con teclado
const gapBase = c[0].duration
await win.click('.icon-btn[aria-label="Deshacer"]')
await win.waitForTimeout(250)
c = await clips()
check('deshacer revierte el movimiento', Math.abs(c[1].start - startBefore) < 0.01)
await win.locator('.tl-clip.video').first().click()
await win.keyboard.press('Delete')
await win.waitForTimeout(300)
c = await clips()
// El hueco de 1.55 s que dejó el recorte se conserva: solo se cierra lo que ocupaba el clip borrado.
check('borrar en la pista principal adelanta lo siguiente', c.length === 1 && Math.abs(c[0].start - (startBefore - gapBase)) < 0.02, `${c.length} clip desde ${c[0]?.start.toFixed(2)}`)

// Inspector y vista previa local
await win.locator('.tl-clip.video').first().click()
await win.click('.pane.right .pane-head button:has-text("Propiedades")')
await win.waitForSelector('.inspector')
const slider = win.locator('.slider input').first()
const sb = await slider.boundingBox()
await win.mouse.click(sb.x + sb.width * 0.6, sb.y + sb.height / 2)
await win.waitForTimeout(300)
c = await clips()
check('el control de escala guarda el valor', Math.abs(c[0].transform.scale - 1) > 0.05, c[0].transform.scale.toFixed(2))

// Estilo desde el compositor de Claude, texto en el timeline y reproducción con teclado
await win.click('.pane.right .pane-head button:has-text("Claude")')
await win.click('.recipe-chips .picker:nth-child(1) .chip')
await win.click('.menu button:has-text("Reel dinámico")')
await win.waitForTimeout(250)
check('cambiar estilo desde el panel', (await rpc('projects.open', id)).recipe.styleId === 'reel-dinamico')
const t0 = await win.textContent('.timecode')
await win.click('.tl-toolbar')
await win.keyboard.press('Space')
await win.waitForTimeout(700)
const running = await win.textContent('.timecode')
await win.keyboard.press('Space')
check('espacio reproduce y pausa', running !== t0, `${t0} → ${running}`)
await win.click('.topbar-title button')
await win.fill('.topbar-title input', 'Nombre nuevo')
await win.keyboard.press('Enter')
await win.waitForTimeout(250)
check('renombrar', (await rpc('projects.open', id)).name === 'Nombre nuevo')
await win.click('.icon-btn[aria-label="Volver a proyectos"]')
await win.waitForSelector('.home')
await win.waitForTimeout(600)
const cover = await win.evaluate(() => document.querySelector('.project-cover img')?.naturalWidth ?? 0)
check('la tarjeta del proyecto muestra su carátula', cover > 0, `${cover} px`)
console.log('errores de consola:', errors.length ? errors.slice(0, 6) : 'ninguno')
await app.close()
