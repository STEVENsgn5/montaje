// Generación de imágenes con Gemini. La clave vive cifrada; aquí solo se usa en el encabezado.
import { readFileSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import type { Asset } from '@shared/types'
import { startJob } from './bus'
import { projectPath, shortId } from './paths'
import { getSecret, getSettings } from './settings'
import { apply } from './store'

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

export async function generateImage(projectId: string, opts: { prompt: string; aspect: string; name?: string; references?: string[]; author: string }): Promise<Asset> {
  const key = getSecret('geminiKey')
  if (!key) throw new Error('Falta la clave de Gemini. Agrégala en Ajustes para generar imágenes.')
  const job = startJob('image', `Generar imagen: ${opts.prompt.slice(0, 40)}`, projectId)
  try {
    const parts: any[] = [{ text: opts.prompt }]
    for (const path of opts.references ?? []) {
      parts.push({ inlineData: { mimeType: MIME[extname(path).toLowerCase()] ?? 'image/png', data: readFileSync(path).toString('base64') } })
    }
    const model = getSettings().imageModel
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: opts.aspect } } })
    })
    if (!res.ok) throw new Error(`Gemini respondió ${res.status}: ${(await res.text()).slice(0, 300)}`)
    const data: any = await res.json()
    const inline = data.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData)?.inlineData
    if (!inline) throw new Error(`Gemini no devolvió imagen: ${JSON.stringify(data.candidates?.[0]?.finishReason ?? data.promptFeedback ?? 'sin detalle')}`)
    const id = shortId()
    const ext = inline.mimeType === 'image/jpeg' ? 'jpg' : 'png'
    const path = projectPath(projectId, 'generated', `${id}.${ext}`)
    writeFileSync(path, Buffer.from(inline.data, 'base64'))
    const [w, h] = opts.aspect.split(':').map(Number)
    const asset: Asset = {
      id, kind: 'image', name: opts.name ?? opts.prompt.slice(0, 36), path, duration: 0, width: 1024, height: Math.round((1024 * h) / w),
      fps: 0, rotation: 0, hasAudio: false, origin: 'generated', prompt: opts.prompt, analysis: { status: 'ready' }
    }
    apply(projectId, [{ op: 'add_asset', args: { asset } }], { author: opts.author, label: `Generar imagen: ${asset.name}` })
    job.done()
    return asset
  } catch (err: any) {
    job.fail(err.message)
    throw err
  }
}
