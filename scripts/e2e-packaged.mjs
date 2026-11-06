// Comprueba la app empaquetada: análisis y sesión real de Claude.
// Uso: node scripts/e2e-packaged.mjs <video> <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { rmSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [video, out] = process.argv.slice(2)
const data = join(out, 'data-app')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ELECTRON_RENDERER_URL'))
const app = await electron.launch({ executablePath: resolve('dist/mac-arm64/Montaje.app/Contents/MacOS/Montaje'), env: { ...env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await win.waitForTimeout(700)
const project = await rpc('projects.create', 'App empaquetada', { formatId: 'reel', styleId: 'reel-dinamico' })
await rpc('media.import', project.id, [video])
let st
for (let i = 0; i < 120; i++) { st = (await rpc('projects.open', project.id)).assets[0].analysis; if (['ready', 'error'].includes(st.status)) break; await win.waitForTimeout(400) }
console.log('análisis', JSON.stringify(st))
await rpc('agents.start', { projectId: project.id, prompt: 'Sin editar nada: dime en una frase de qué trata el material según su transcripción.', planFirst: false })
await rpc('window.minimize')
await win.waitForTimeout(1500)
let conv
for (let i = 0; i < 120; i++) { conv = await rpc('agents.conversation', project.id); const r = conv.runs.at(-1); if (r && !['running', 'waiting'].includes(r.status)) break; await new Promise((f) => setTimeout(f, 1000)) }
await rpc('window.restore')
const run = conv.runs.at(-1)
console.log('corrida', run.status, 'US$', run.costUsd, '\n', conv.entries.filter((e) => e.kind !== 'user').map((e) => e.text ?? e.kind).join('\n '))
await app.close()
