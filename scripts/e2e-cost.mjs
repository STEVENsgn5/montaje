// Comprueba cómo se muestra el costo de una corrida: con el plan de Claude y con clave de Anthropic.
// No gasta tokens: escribe corridas de ejemplo en la conversación de dos proyectos.
// Uso: node scripts/e2e-cost.mjs <carpeta-de-salida>
import { _electron as electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [out] = process.argv.slice(2)
const data = mkdtempSync(join(out, 'data-cost-'))
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { mcpPort: 3957 })

let failures = 0
const check = (ok, label) => { console.log(`${ok ? 'OK   ' : 'FALLA'} ${label}`); if (!ok) failures++ }

for (const [name, billing] of [['Costo con plan', 'plan'], ['Costo con clave', 'api']]) {
  const project = await rpc('projects.create', name, { formatId: 'reel' })
  const now = Date.now()
  const conversation = {
    projectId: project.id,
    entries: [{ kind: 'user', id: 'u1', text: 'Prueba', at: now - 60_000 }],
    runs: [{ id: 'r1', projectId: project.id, status: 'done', prompt: 'Prueba', startedAt: now - 60_000, endedAt: now - 30_000, agents: [], edits: 3, checkpointId: 'x', costUsd: 0.354, billing, planName: billing === 'plan' ? 'Claude Max' : undefined }]
  }
  writeFileSync(join(data, 'projects', project.id, 'conversation.json'), JSON.stringify(conversation))
}

await win.reload()
await win.waitForSelector('.home')
for (const [name, expectText, expectTitle] of [
  ['Costo con plan', 'incluido en tu plan (≈ US$0.35)', 'límite de tu plan Claude Max'],
  ['Costo con clave', '· US$0.354', 'Cobrado por uso']
]) {
  await win.click(`.project-card:has-text("${name}")`)
  await win.waitForSelector('.editor')
  await win.click('.pane.right .pane-head button:has-text("Claude")')
  const small = await win.waitForSelector('.run-summary small')
  const text = await small.textContent()
  const title = await small.getAttribute('title')
  check(text.includes(expectText), `${name}: «${text}»`)
  check((title ?? '').includes(expectTitle), `${name}, al pasar el mouse: «${title}»`)
  if (name === 'Costo con plan') await win.screenshot({ path: join(out, 'costo-plan.png') })
  await win.click('button[aria-label="Volver a proyectos"]')
  await win.waitForSelector('.home')
}

await win.click('.sidebar button:has-text("Ajustes")')
await win.waitForSelector('.slider')
const slider = await win.textContent('.slider')
check(slider.includes('Tope por corrida') && slider.includes('Con tu plan no se cobra'), `Ajustes sin clave: «${slider.replace(/\s+/g, ' ').trim()}»`)
const hint = await win.textContent('.field-hint')
check(hint.includes('usa tu plan de Claude'), `Ajustes, clave de Anthropic: «${hint}»`)
await win.screenshot({ path: join(out, 'costo-ajustes.png') })

await app.close()
console.log(failures ? `${failures} fallas` : 'Todo bien')
process.exit(failures ? 1 : 0)
