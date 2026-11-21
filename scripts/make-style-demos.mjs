// Genera el video de demostración de cada estilo con el motor real de RawCut, sin Claude y sin gastar tokens.
// Material: videos propios de .RAW y voz sintética de macOS. No usar material de clientes: estos videos van en el repositorio.
// Uso: node scripts/make-style-demos.mjs <carpeta-de-trabajo>
import { _electron as electron } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const work = resolve(process.argv[2])
const ffmpeg = resolve('node_modules/ffmpeg-static/ffmpeg')
const reel = join(homedir(), 'Proyectos/raw-web/assets/reel-h264.mp4')
const portada = join(homedir(), 'Proyectos/raw-web/assets/portada-h264.mp4')
const outDir = resolve('resources/style-demos')
const SOURCE = 'Usa material de .RAW y voz sintética.'

// Tomas: ciudad (reel 0–7.1), iglesia (reel 7.2–13.8), logo (reel 14–18.5), cascada y piscina (portada).
const city = (a = 0.5, b = 6.9) => [reel, a, b]
const church = (a = 7.3, b = 13.7) => [reel, a, b]
const logo = (a = 14.2, b = 18) => [reel, a, b]
const waterfall = [portada, 0.2, 2.6]
const pool = [portada, 3.3, 4.8]

const DEMOS = {
  'reel-dinamico': {
    format: 'reel',
    voice: '¿Editar un video te toma toda la tarde? [[slnc 700]] Con este ritmo no hay silencios ni muletillas. [[slnc 600]] Cada frase cambia algo en pantalla. [[slnc 700]] Por eso la gente se queda hasta el final.',
    shots: [church(7.3, 11), city(1, 4.5), pool, waterfall, church(10, 13.7), city(3.5, 6.9)]
  },
  'clip-podcast': {
    format: 'reel',
    voice: 'Lo que más me sorprendió fue esto. [[slnc 500]] La gente no recuerda lo que dijiste. [[slnc 400]] Recuerda cómo se lo contaste. [[slnc 600]] Por eso una buena historia vale más que diez consejos.',
    shots: [city(0.5, 6.9), church(), city(3, 6.9)],
    texts: [{ text: 'Lo que nadie te dice de las historias', start: 0.1, duration: 3.2, style: { y: 0.13, size: 0.03, weight: 700, background: 'rgba(0,0,0,0.65)', maxWidth: 0.8, animationIn: 'fade' } }]
  },
  'educativo-youtube': {
    format: 'youtube',
    voice: 'En este video vas a aprender tres cosas. [[slnc 800]] Primero, cómo elegir tu mejor toma. [[slnc 700]] Segundo, cómo ordenar las ideas. [[slnc 700]] Y tercero, cómo cerrar con un siguiente paso claro.',
    shots: [city(0.5, 6.9), church(), city(2, 6.9)],
    texts: [
      { text: 'Tres claves para editar mejor', start: 0.2, duration: 2.5, style: { y: 0.14, x: 0.05, align: 'left', size: 0.05, weight: 700, animationIn: 'up' } },
      { text: '1. Elige tu mejor toma', at: 'Primero', duration: 2.7, style: { y: 0.14, x: 0.05, align: 'left', size: 0.042, weight: 600, background: 'rgba(0,0,0,0.6)', animationIn: 'fade' } },
      { text: '2. Ordena las ideas', at: 'Segundo', duration: 2.7, style: { y: 0.14, x: 0.05, align: 'left', size: 0.042, weight: 600, background: 'rgba(0,0,0,0.6)', animationIn: 'fade' } },
      { text: '3. Cierra con un paso claro', at: 'tercero', duration: 3, style: { y: 0.14, x: 0.05, align: 'left', size: 0.042, weight: 600, background: 'rgba(0,0,0,0.6)', animationIn: 'fade' } }
    ]
  },
  cinematografico: {
    format: 'cinema',
    voice: 'Hay ciudades que se entienden mejor desde arriba. [[slnc 1400]] Cuando cae la tarde, todo se detiene un momento. [[slnc 1200]] Y entonces, empieza otra historia.',
    shots: [waterfall, pool, city(1, 6.9), church(), logo(14.2, 17.5)],
    transitionsAt: [2.4, 3.9, 9.8, 16.2],
    texts: [{ text: 'BUCARAMANGA', start: 4.2, duration: 3, style: { font: 'Didot', y: 0.5, size: 0.075, weight: 400, letterSpacing: 0.28, animationIn: 'fade' } }]
  },
  'anuncio-directo': {
    format: 'reel',
    voice: '¿Tus videos tardan días en salir? [[slnc 500]] Ráu cat los edita por ti, con tu estilo. [[slnc 500]] Revisas cada corte y decides qué se queda. [[slnc 500]] Pruébalo hoy.',
    shots: [pool, church(8, 10.5), waterfall, city(2, 6.9)],
    cta: { text: 'Pruébalo hoy', duration: 2.2 },
    brand: { before: 'los edita', name: 'RawCut' }
  }
}

const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 24 })

function buildSource(id, demo, dir) {
  const voice = join(dir, 'voz.aiff')
  run('say', ['-v', 'Paulina', '-o', voice, demo.voice])
  const inputs = demo.shots.flatMap(([file, a, b]) => ['-ss', String(a), '-t', String(b - a), '-i', file])
  const filters = demo.shots.map((_, i) => `[${i}:v]scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,fps=30,setpts=PTS-STARTPTS[v${i}]`)
  const chain = demo.shots.map((_, i) => `[v${i}]`).join('')
  const out = join(dir, `${id}-material.mp4`)
  run(ffmpeg, ['-y', '-loglevel', 'error', ...inputs, '-i', voice, '-filter_complex', `${filters.join(';')};${chain}concat=n=${demo.shots.length}:v=1:a=0[v]`, '-map', '[v]', '-map', `${demo.shots.length}:a:0`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-c:a', 'aac', '-shortest', out])
  return out
}

mkdirSync(outDir, { recursive: true })
const data = join(work, 'data')
rmSync(data, { recursive: true, force: true })
mkdirSync(data, { recursive: true })
const app = await electron.launch({ args: ['.'], cwd: resolve('.'), env: { ...process.env, MONTAJE_DATA: data, MONTAJE_TEST: '1' } })
app.process().stderr?.on('data', (d) => process.stderr.write(`[proceso principal] ${d}`))
app.on('close', () => console.log('[la app se cerró]'))
const win = await app.firstWindow()
await win.waitForSelector('.home')
const rpc = (method, ...args) => win.evaluate(([m, a]) => window.montaje.rpc(m, ...a), [method, args])
await rpc('settings.update', { mcpPort: 3957 })

let rpcId = 1
async function tool(name, args = {}) {
  const res = await fetch('http://127.0.0.1:3957/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method: 'tools/call', params: { name, arguments: args } }) })
  const r = (await res.json()).result
  const text = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join(' ')
  if (r.isError) throw new Error(`${name}: ${text}`)
  return text
}

const styles = await rpc('library.styles')
const manifest = {}
for (const [id, demo] of Object.entries(DEMOS)) {
  const style = styles.find((s) => s.id === id)
  const source = buildSource(id, demo, work)
  const project = await rpc('projects.create', `Demo ${style.name}`, { formatId: demo.format, styleId: id })
  const [asset] = await rpc('media.import', project.id, [source])
  for (let i = 0; i < 200; i++) {
    if ((await rpc('projects.open', project.id)).assets[0].analysis.status === 'ready') break
    await win.waitForTimeout(250)
  }
  await tool('add_clip', { assetId: asset.id })
  const { pace, zooms, captions, color, transition } = style.params
  if (pace.removeSilences) await tool('remove_silences', { minSilence: pace.silenceMin, padding: pace.padding })
  if (demo.format !== 'youtube' && demo.format !== 'cinema') await tool('smart_reframe')

  let p = await rpc('projects.open', project.id)
  const clips = () => p.tracks[0].clips
  if (zooms.enabled) {
    let lastZoom = -99
    let punch = false
    for (const clip of clips()) {
      if (clip.duration < 1.2 || clip.start - lastZoom < zooms.every - 1) continue
      const end = Math.min(clip.start + clip.duration - 0.1, clip.start + 2.6)
      await tool('add_zoom', { clipId: clip.id, start: clip.start + 0.1, end, amount: zooms.amount, style: punch ? 'punch' : 'smooth' })
      lastZoom = clip.start
      punch = !punch
    }
  }
  if (color) await tool('set_color', { all: true, ...color })
  // Una disolución en cada cambio de toma, donde el corte coincide con un clip.
  if (transition === 'fade') {
    for (const at of demo.transitionsAt ?? []) {
      await tool('split_clip', { time: at }).catch(() => undefined)
    }
    p = await rpc('projects.open', project.id)
    for (const clip of clips().slice(1)) await tool('add_transition', { clipId: clip.id, type: 'fade', duration: 0.6 })
  }
  if (captions) await tool('generate_captions', { preset: captions })
  if (demo.brand) {
    // El modelo de voz no conoce la marca: se corrige la palabra que va justo antes de la frase indicada.
    const current = await rpc('projects.open', project.id)
    const clip = current.tracks.flatMap((t) => t.clips).find((c) => c.type === 'captions')
    const [first, second] = demo.brand.before.split(' ')
    let at = clip.words.findIndex((w, i) => w.text.toLowerCase() === first && clip.words[i + 1]?.text.toLowerCase().startsWith(second))
    if (at < 1) throw new Error(`No encontré "${demo.brand.before}" en los subtítulos de ${id}`)
    // "Ráu cat" puede llegar como una o dos palabras.
    const start = clip.words[at - 2] && /^r[aá]u$/i.test(clip.words[at - 2].text) ? at - 2 : at - 1
    const words = [...clip.words.slice(0, start), { ...clip.words[start], text: demo.brand.name, e: clip.words[at - 1].e }, ...clip.words.slice(at)]
    await rpc('projects.apply', project.id, [{ op: 'update_clip', args: { clipId: clip.id, patch: { words } } }], 'Corregir la marca')
  }
  p = await rpc('projects.open', project.id)
  const words = await rpc('media.timelineWords', project.id)
  const total = p.tracks.reduce((m, t) => t.clips.reduce((x, c) => Math.max(x, c.start + c.duration), m), 0)
  for (const { at, ...text } of demo.texts ?? []) {
    const start = at ? words.find((w) => w.w.toLowerCase().startsWith(at.toLowerCase()))?.s : text.start
    if (start === undefined) throw new Error(`No aparece "${at}" en ${id}`)
    await tool('add_text', { ...text, start, duration: Math.min(text.duration, total - start) })
  }
  if (demo.cta) {
    await tool('add_text', { text: demo.cta.text, start: total - demo.cta.duration, duration: demo.cta.duration, style: { y: 0.42, size: 0.062, weight: 900, background: style.accent, padding: 0.45, radius: 0.3, animationIn: 'pop', animationOut: 'none' } })
  }
  await tool('normalize_audio')

  const draft = join(work, `${id}-borrador.mp4`)
  await rpc('export.to', project.id, 'draft', draft)
  const final = join(outDir, `${id}.mp4`)
  run(ffmpeg, ['-y', '-loglevel', 'error', '-i', draft, '-c:v', 'libx264', '-preset', 'slow', '-crf', '27', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', final])
  run(ffmpeg, ['-y', '-loglevel', 'error', '-ss', String(total * 0.4), '-i', final, '-frames:v', '1', '-q:v', '4', join(outDir, `${id}.jpg`)])
  const w = Math.round(project.format.width / 2 / 2) * 2
  const h = Math.round(project.format.height / 2 / 2) * 2
  manifest[id] = { title: `Demo de ${style.name}`, duration: +total.toFixed(2), width: w, height: h, source: SOURCE }
  console.log(`${id}: ${total.toFixed(1)} s, ${w}×${h}, ${clips().length} clips`)
}
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2))
await app.close()
