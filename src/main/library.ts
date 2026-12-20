// Biblioteca de estilos, marcas y recetas. Un estilo es una carpeta con SKILL.md y style.json.
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Brand, SavedRecipe, Style, StyleExample } from '@shared/types'
import { startJob } from './bus'
import { probe } from './media'
import { dataDir, ffmpegPath, shortId } from './paths'
import { SEED_BRANDS, SEED_STYLES } from './seeds'

const exec = promisify(execFile)

const stylesDir = () => join(dataDir(), 'library', 'styles')
const brandsDir = () => join(dataDir(), 'library', 'brands')
const recipesFile = () => join(dataDir(), 'library', 'recetas.json')

const slug = (name: string) => name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || shortId()

function stripFrontmatter(md: string): string {
  return md.startsWith('---') ? md.replace(/^---[\s\S]*?\n---\n*/, '') : md
}

export function ensureLibrary() {
  mkdirSync(stylesDir(), { recursive: true })
  mkdirSync(brandsDir(), { recursive: true })
  const marker = join(dataDir(), 'library', '.sembrada')
  if (!existsSync(marker)) {
    for (const style of SEED_STYLES) saveStyle({ ...style, updatedAt: Date.now() })
    for (const brand of SEED_BRANDS) saveBrand({ ...brand, updatedAt: Date.now() })
    writeFileSync(marker, new Date().toISOString())
  }
  attachBundledDemos()
}

/**
 * Copia los demos incluidos en la app y los actualiza cuando cambia su versión.
 * Si borraste un demo, no vuelve: solo se reemplazan los que siguen en el estilo.
 */
const DEMOS_VERSION = 2

function attachBundledDemos() {
  const marker = join(dataDir(), 'library', `.demos-${DEMOS_VERSION}`)
  const firstTime = !existsSync(join(dataDir(), 'library', '.demos-1'))
  const bundled = join(app.getAppPath(), 'resources', 'style-demos').replace('app.asar', 'app.asar.unpacked')
  const manifestFile = join(bundled, 'manifest.json')
  if (existsSync(marker) || !existsSync(manifestFile)) return
  const manifest: Record<string, Pick<StyleExample, 'title' | 'duration' | 'width' | 'height' | 'source'>> = JSON.parse(readFileSync(manifestFile, 'utf8'))
  for (const [styleId, meta] of Object.entries(manifest)) {
    const style = readStyle(styleId)
    if (!style) continue
    const current = style.examples?.find((e) => e.kind === 'demo' && e.file === `demo-${styleId}.mp4`)
    if (!current && !firstTime) continue
    const dir = join(stylesDir(), styleId, 'examples')
    mkdirSync(dir, { recursive: true })
    const example: StyleExample = { ...meta, id: current?.id ?? shortId(), kind: 'demo', file: `demo-${styleId}.mp4`, poster: `demo-${styleId}.jpg`, addedAt: current?.addedAt ?? Date.now() }
    copyFileSync(join(bundled, `${styleId}.mp4`), join(dir, example.file))
    copyFileSync(join(bundled, `${styleId}.jpg`), join(dir, example.poster))
    const others = (style.examples ?? []).filter((e) => e.id !== current?.id)
    saveStyle({ ...style, examples: current ? (style.examples ?? []).map((e) => (e.id === current.id ? example : e)) : [...others, example] })
  }
  writeFileSync(join(dataDir(), 'library', '.demos-1'), new Date().toISOString())
  writeFileSync(marker, new Date().toISOString())
}

function readStyle(dirName: string): Style | undefined {
  const dir = join(stylesDir(), dirName)
  try {
    const meta = JSON.parse(readFileSync(join(dir, 'style.json'), 'utf8')) as Omit<Style, 'skill'>
    const skill = stripFrontmatter(readFileSync(join(dir, 'SKILL.md'), 'utf8'))
    const examples = (meta.examples ?? [])
      .map((e) => ({ ...e, path: join(dir, 'examples', e.file), posterPath: join(dir, 'examples', e.poster) }))
      .filter((e) => existsSync(e.path))
    return { ...meta, skill, examples }
  } catch { return undefined }
}

export function listStyles(): Style[] {
  ensureLibrary()
  return readdirSync(stylesDir()).flatMap((dir) => {
    const style = readStyle(dir)
    return style ? [style] : []
  }).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
}

export const getStyle = (id?: string): Style | undefined => (id ? listStyles().find((s) => s.id === id) : undefined)

export function saveStyle(style: Style): Style {
  if (style.id && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(style.id)) throw new Error('Id de estilo no válido: solo letras, números, punto, guion y guion bajo')
  // Un estilo nuevo con el nombre de otro no debe sobrescribirlo.
  let id = style.id
  if (!id) {
    id = slug(style.name)
    if (existsSync(join(stylesDir(), id))) id = `${id}-${shortId().slice(0, 4)}`
  }
  const examples = style.examples?.map(({ path: _path, posterPath: _poster, ...rest }) => rest)
  const full: Style = { ...style, id, examples, updatedAt: Date.now() }
  const dir = join(stylesDir(), id)
  mkdirSync(dir, { recursive: true })
  const { skill, ...meta } = full
  writeFileSync(join(dir, 'style.json'), JSON.stringify(meta, null, 2))
  const oneLine = full.description.replace(/\s+/g, ' ').trim()
  // Mismo formato de las skills de Claude: se puede copiar a ~/.claude/skills tal cual.
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${id}\ndescription: ${JSON.stringify(oneLine)}\n---\n\n${skill.trim()}\n`)
  return full
}

export function duplicateStyle(id: string): Style {
  const style = getStyle(id)
  if (!style) throw new Error('Ese estilo ya no existe')
  const newId = `${id}-${shortId().slice(0, 4)}`
  const from = join(stylesDir(), id, 'examples')
  if (existsSync(from)) cpSync(from, join(stylesDir(), newId, 'examples'), { recursive: true })
  return saveStyle({ ...style, id: newId, name: `${style.name} (copia)`, builtin: false, favorite: false })
}

const EXAMPLE_SECONDS = 60

/** Guarda una copia liviana del video dentro de la carpeta del estilo, para que el estilo sea portable. */
export async function addStyleExample(styleId: string, sourcePath: string, opts: { kind: StyleExample['kind']; title?: string; source?: string }): Promise<Style> {
  const style = getStyle(styleId)
  if (!style) throw new Error('Ese estilo ya no existe')
  const info = await probe(sourcePath)
  if (info.kind !== 'video') throw new Error(`${info.name} no es un video. Los ejemplos de un estilo deben ser videos.`)
  const id = shortId()
  const dir = join(stylesDir(), styleId, 'examples')
  mkdirSync(dir, { recursive: true })
  const file = `${id}.mp4`
  const poster = `${id}.jpg`
  const job = startJob('analysis', `Preparar ejemplo de ${style.name}`)
  try {
    await exec(ffmpegPath(), [
      '-y', '-loglevel', 'error', '-i', sourcePath, '-t', String(EXAMPLE_SECONDS),
      '-vf', "scale='if(gt(iw,ih),min(1280,iw),min(720,iw))':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', join(dir, file)
    ], { maxBuffer: 1 << 22 })
    await exec(ffmpegPath(), ['-y', '-loglevel', 'error', '-ss', String(Math.min(info.duration * 0.25, 8)), '-i', join(dir, file), '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', join(dir, poster)], { maxBuffer: 1 << 22 })
    const out = await probe(join(dir, file))
    const example: StyleExample = { id, kind: opts.kind, title: opts.title ?? info.name, file, poster, duration: out.duration, width: out.width, height: out.height, source: opts.source ?? info.name, addedAt: Date.now() }
    const saved = saveStyle({ ...style, examples: [...(style.examples ?? []), example] })
    job.done()
    return getStyle(saved.id) ?? saved
  } catch (err: any) {
    rmSync(join(dir, file), { force: true })
    rmSync(join(dir, poster), { force: true })
    job.fail(err.message)
    throw err
  }
}

export function removeStyleExample(styleId: string, exampleId: string): Style {
  const style = getStyle(styleId)
  if (!style) throw new Error('Ese estilo ya no existe')
  const example = style.examples?.find((e) => e.id === exampleId)
  if (example?.path) rmSync(example.path, { force: true })
  if (example?.posterPath) rmSync(example.posterPath, { force: true })
  const saved = saveStyle({ ...style, examples: style.examples?.filter((e) => e.id !== exampleId) })
  return getStyle(saved.id) ?? saved
}

export function deleteStyle(id: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error('Id de estilo no válido')
  rmSync(join(stylesDir(), id), { recursive: true, force: true })
}

export function listBrands(): Brand[] {
  ensureLibrary()
  return readdirSync(brandsDir()).flatMap((file) => {
    try { return [JSON.parse(readFileSync(join(brandsDir(), file), 'utf8')) as Brand] } catch { return [] }
  }).sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
}

export const getBrand = (id?: string): Brand | undefined => (id ? listBrands().find((b) => b.id === id) : undefined)

export function saveBrand(brand: Brand): Brand {
  const full: Brand = { ...brand, id: brand.id || slug(brand.name), updatedAt: Date.now() }
  writeFileSync(join(brandsDir(), `${full.id}.json`), JSON.stringify(full, null, 2))
  return full
}

export function deleteBrand(id: string) { rmSync(join(brandsDir(), `${id}.json`), { force: true }) }

export function listRecipes(): SavedRecipe[] {
  try { return JSON.parse(readFileSync(recipesFile(), 'utf8')) } catch { return [] }
}

export function saveRecipe(recipe: SavedRecipe): SavedRecipe[] {
  const full = { ...recipe, id: recipe.id || shortId() }
  const list = [...listRecipes().filter((r) => r.id !== full.id), full]
  mkdirSync(join(dataDir(), 'library'), { recursive: true })
  writeFileSync(recipesFile(), JSON.stringify(list, null, 2))
  return list
}

export function deleteRecipe(id: string): SavedRecipe[] {
  const list = listRecipes().filter((r) => r.id !== id)
  writeFileSync(recipesFile(), JSON.stringify(list, null, 2))
  return list
}
