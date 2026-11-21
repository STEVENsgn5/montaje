// Comprueba que la app empaquetada graba escenas animadas (GSAP y Three.js salen del paquete).
// Uso: node scripts/e2e-packaged-anim.mjs <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [out] = process.argv.slice(2)
const data = mkdtempSync(join(out, 'data-app-anim-'))
const app = await electron.launch({ executablePath: resolve('dist/mac-arm64/RawCut.app/Contents/MacOS/RawCut'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3959 })
const formats = await rpc('anim.formats')
console.log('formatos:', formats.map((f) => `${f.id}${f.example ? ' (con ejemplo)' : ''}`).join(', '))
for (const id of ['explicativo-3d', 'tipografia-cinetica']) {
  const project = await rpc('projects.create', `Empaquetada ${id}`, { formatId: 'reel' })
  const results = await rpc('anim.useTemplate', project.id, id, false)
  console.log(id, results.map((r) => `${r.ok ? 'OK' : 'FALLA'} ${r.message.slice(0, 120)}`).join(' | '))
}
await app.close()
