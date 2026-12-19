// Salir con una exportación en curso no puede dejar mudo al proceso principal (fallo del 2026-12-19).
// Uso: node scripts/e2e-quit.mjs <video-de-un-minuto-o-más> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [video, out] = process.argv.slice(2)
const data = resolve(out, 'data-quit')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
// Sin servidor MCP: el 3950 puede ser de tu app real.
writeFileSync(join(data, 'settings.json'), JSON.stringify({ mcpEnabled: false }))
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['ELECTRON_RENDERER_URL', 'MONTAJE_TEST'].includes(k)))
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...env, MONTAJE_DATA: data } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (method, ...args) => win.evaluate(([m, a]) => window.montaje.rpc(m, ...a), [method, args])

// Sustituye el diálogo nativo: nadie tiene que hacer clic y la prueba decide la respuesta.
await app.evaluate(({ dialog }) => {
  globalThis.asked = []
  dialog.showMessageBox = () => new Promise((done) => globalThis.asked.push((response) => done({ response })))
  dialog.showMessageBoxSync = () => { throw new Error('El diálogo de salida no puede ser síncrono') }
})
const quit = () => app.evaluate(({ app }) => { setImmediate(() => app.quit()) })
const asked = () => app.evaluate(() => globalThis.asked.length)
const answer = (response) => app.evaluate((_e, r) => globalThis.asked.at(-1)(r), response)

const project = await rpc('projects.create', 'Salida', { formatId: 'reel' })
await rpc('media.import', project.id, [resolve(video)])
const [asset] = (await rpc('projects.open', project.id)).assets
await rpc('projects.apply', project.id, [{ op: 'add_clip', args: { assetId: asset.id } }], 'Clip')
await win.evaluate(([id, path]) => { window.montaje.rpc('export.to', id, 'x', path).catch(() => undefined) }, [project.id, join(data, 'salida.mp4')])
await win.waitForTimeout(1500)
assert.ok((await rpc('system.snapshot')).jobs.some((j) => j.status === 'running'), 'El video es muy corto: la exportación ya terminó')

await quit()
await quit()
await win.waitForTimeout(500)
assert.equal(await asked(), 1, 'Debe preguntar una sola vez')
assert.equal((await rpc('projects.list')).length, 1, 'El RPC debe responder con el aviso abierto')
console.log('✓ con el aviso abierto el RPC responde')

await answer(0)
await win.waitForTimeout(500)
assert.equal((await rpc('projects.list')).length, 1)
console.log('✓ «Seguir trabajando» deja la app abierta')

await quit()
await win.waitForTimeout(500)
assert.equal(await asked(), 2)
const closed = app.waitForEvent('close', { timeout: 20_000 })
await answer(1)
await closed
console.log('✓ «Salir» cierra la app con la exportación en curso')
assert.match(readFileSync(join(data, 'logs', 'main.log'), 'utf8'), /Salida confirmada/)
console.log('✓ queda registro en', join(data, 'logs', 'main.log'))
