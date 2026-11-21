// Corrida real con Claude: plan, aprobación, edición, segundo plano y revisión.
// Uso: node scripts/e2e-agents.mjs <video> <carpeta-de-salida> [tope-usd]
import { _electron as electron } from 'playwright-core'
import { rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [video, out, budget = '1'] = process.argv.slice(2)
const data = join(out, 'data-agents')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
// Quita las variables de la sesión actual de Claude Code: la app corre por su cuenta.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ANTHROPIC_BASE_URL'))
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (method, ...args) => win.evaluate(([m, a]) => window.montaje.rpc(m, ...a), [method, args])
await rpc('settings.update', { maxBudgetUsd: +budget })
const project = await rpc('projects.create', 'Reel de prueba', { formatId: 'reel', styleId: 'reel-dinamico', brandId: 'steven-sanguino' })
await rpc('media.import', project.id, [video])
for (let i = 0; i < 200; i++) {
  const st = (await rpc('projects.open', project.id)).assets[0].analysis.status
  if (st === 'ready' || st === 'error') break
  await win.waitForTimeout(500)
}
await win.evaluate(() => 0)
await win.reload()
await win.waitForSelector('.home')
await win.waitForTimeout(400)
await win.click('.project-card:not(.new-card)')
await win.waitForSelector('.editor')

const prompt = 'Haz un reel con este material: quita silencios y muletillas, deja solo una de las dos tomas repetidas (la mejor), adapta al formato y añade subtítulos. Sin imágenes generadas ni música.'
const started = Date.now()
await rpc('agents.start', { projectId: project.id, prompt, planFirst: true })
const elapsed = () => ((Date.now() - started) / 1000).toFixed(0) + ' s'
let approved = false, shotPlan = false, shotBusy = false, shotMini = false, conv
const timeoutAt = Date.now() + 9 * 60_000
while (Date.now() < timeoutAt) {
  conv = await rpc('agents.conversation', project.id)
  const run = conv.runs.at(-1)
  const plan = conv.entries.find((e) => e.kind === 'plan' && e.state === 'pending')
  if (plan && !shotPlan) {
    shotPlan = true
    console.log(`[${elapsed()}] plan: ${plan.title}\n   ${plan.summary}\n   - ${plan.steps.join('\n   - ')}`)
    await win.waitForTimeout(300)
    await win.screenshot({ path: join(out, '10-plan.png') })
  }
  if (plan && !approved) {
    approved = true
    await rpc('agents.answerPlan', project.id, plan.id, 'approved')
  }
  const workers = run?.agents.filter((a) => a.status === 'working' && a.key !== 'director') ?? []
  if (workers.length && !shotBusy) {
    shotBusy = true
    console.log(`[${elapsed()}] trabajando: ${workers.map((a) => `${a.role}: ${a.activity}`).join(' | ')}`)
    await win.screenshot({ path: join(out, '11-agentes.png') })
  }
  if (run?.agents.length > 2 && !shotMini) {
    shotMini = true
    await rpc('window.minimize')
    await win.waitForTimeout(1200)
    const mini = app.windows().find((w) => w.url().includes('#mini'))
    if (mini) await mini.screenshot({ path: join(out, '12-mini.png') })
    await rpc('window.restore')
    await win.waitForTimeout(300)
  }
  if (run && !['running', 'waiting'].includes(run.status)) break
  await win.waitForTimeout(1000)
}
const run = conv.runs.at(-1)
console.log(`[${elapsed()}] estado=${run?.status} cambios=${run?.edits} costo=US$${run?.costUsd?.toFixed(3)} entrada=${run?.inputTokens} salida=${run?.outputTokens}`)
console.log('agentes:', run?.agents.map((a) => `${a.role}(${a.status}, ${a.tools} herramientas)`).join(', '))
for (const e of conv.entries) {
  if (e.kind === 'text') console.log(`\n[${e.agent}] ${e.text.slice(0, 600)}`)
  if (e.kind === 'error') console.log(`\n[ERROR] ${e.text}`)
  if (e.kind === 'media') writeFileSync(join(out, '14-calidad.jpg'), Buffer.from(e.dataUrl.split(',')[1], 'base64'))
}
const history = await rpc('projects.history', project.id)
console.log('\nhistorial:', history.slice(0, 18).map((h) => `${h.author}: ${h.label}`).join(' · '))
await win.waitForTimeout(800)
await win.screenshot({ path: join(out, '13-final.png') })
const exported = join(out, 'reel-claude.mp4')
if (run?.edits) await rpc('export.to', project.id, 'social', exported)
await app.close()
