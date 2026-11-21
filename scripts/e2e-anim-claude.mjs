// Corrida real: Claude crea un video animado desde un tema. Gasta tokens.
// Uso: node scripts/e2e-anim-claude.mjs <formato> "<tema>" <segundos> <carpeta-de-salida> [tope-usd]
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [formatId, topic, seconds, out, budget = '3'] = process.argv.slice(2)
// Cada corrida usa una carpeta de datos nueva: no hace falta borrar nada.
const data = mkdtempSync(join(out, 'data-anim-claude-'))
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') && k !== 'ANTHROPIC_BASE_URL'))
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (m, ...a) => win.evaluate(([x, y]) => window.montaje.rpc(x, ...y), [m, a])
await rpc('settings.update', { maxBudgetUsd: +budget, mcpPort: 3958 })
const project = await rpc('projects.create', topic.slice(0, 40), { formatId: 'reel' })
await rpc('anim.setup', project.id, formatId, true)
const formats = await rpc('anim.formats')
const name = formats.find((f) => f.id === formatId).name
const started = Date.now()
const elapsed = () => `${Math.round((Date.now() - started) / 1000)} s`
await rpc('agents.start', { projectId: project.id, prompt: `Crea un video animado con el formato «${name}» sobre: ${topic}\nDuración aproximada: ${seconds} s. Hay voz de borrador: la narración de cada escena se dice en voz alta.`, planFirst: true })
let conv
const until = Date.now() + 14 * 60_000
let approved = false
while (Date.now() < until) {
  conv = await rpc('agents.conversation', project.id)
  const plan = conv.entries.find((e) => e.kind === 'plan' && e.state === 'pending')
  if (plan && !approved) {
    approved = true
    console.log(`[${elapsed()}] plan: ${plan.title}\n  - ${plan.steps.join('\n  - ')}`)
    await rpc('agents.answerPlan', project.id, plan.id, 'approved')
  }
  const run = conv.runs.at(-1)
  if (run && !['running', 'waiting'].includes(run.status)) break
  await new Promise((r) => setTimeout(r, 2000))
}
const run = conv.runs.at(-1)
console.log(`[${elapsed()}] estado=${run.status} cambios=${run.edits} costo=US$${run.costUsd?.toFixed(3)} entrada=${run.inputTokens} salida=${run.outputTokens}`)
console.log('agentes:', run.agents.map((a) => `${a.role}(${a.status}, ${a.tools})`).join(', '))
for (const e of conv.entries) if (e.kind === 'text' || e.kind === 'error') console.log(`\n[${e.agent ?? 'ERROR'}] ${e.text.slice(0, 500)}`)
const p = await rpc('projects.open', project.id)
console.log('\nescenas:', p.animation.scenes.map((s) => `${s.title} [${s.status} ${s.duration?.toFixed(1) ?? '-'} s]`).join(' · '))
const total = p.tracks[0].clips.reduce((s, c) => s + c.duration, 0)
if (total > 0) {
  const video = join(out, `claude-${formatId}.mp4`)
  await rpc('export.to', project.id, 'social', video)
  const ff = resolve('node_modules/ffmpeg-static/ffmpeg')
  const n = 12
  const times = Array.from({ length: n }, (_, i) => ((total * (i + 0.5)) / n).toFixed(2))
  const layout = times.map((_, i) => `${i % 6 === 0 ? '0' : Array.from({ length: i % 6 }, (_, k) => `w${k}`).join('+')}_${i < 6 ? '0' : 'h0'}`).join('|')
  const filter = `${times.map((_, i) => `[${i}:v]scale=150:-2,trim=end_frame=1[f${i}]`).join(';')};${times.map((_, i) => `[f${i}]`).join('')}xstack=inputs=${n}:layout=${layout}`
  execFileSync(ff, ['-y', '-loglevel', 'error', ...times.flatMap((t) => ['-ss', t, '-i', video]), '-filter_complex', filter, '-frames:v', '1', join(out, `claude-${formatId}.jpg`)])
  console.log(`video: ${total.toFixed(1)} s`)
}
await app.close()
