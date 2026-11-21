import { AudioLines, ImagePlus, Loader2, Plus, Sparkles, TriangleAlert } from 'lucide-react'
import { fmtTime } from '@shared/timeline'
import type { Asset } from '@shared/types'
import { mediaUrl } from '../engine/compositor'
import { rpc, useApp } from '../store'
import { Empty } from '../ui/kit'

function AssetCard({ asset, dir }: { asset: Asset; dir: string }) {
  const { edit, project } = useApp()
  const src = asset.kind === 'image' ? mediaUrl(asset.path) : asset.kind === 'video' && asset.analysis.status === 'ready' ? mediaUrl(`${dir}/thumbs/${asset.id}-cover.jpg`) : null
  const add = () => void edit([{ op: 'add_clip', args: { assetId: asset.id } }], `Añadir ${asset.name}`)
  const status = asset.analysis.status
  const words = asset.analysis.words ?? 0
  return (
    <article className="asset" draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-montaje-asset', asset.id); e.dataTransfer.effectAllowed = 'copy' }} onDoubleClick={add} title={asset.prompt ?? asset.name}>
      <div className="asset-thumb">
        {src ? <img key={status} src={src} alt="" draggable={false} onError={(e) => { e.currentTarget.style.opacity = '0' }} /> : asset.kind === 'audio' ? <AudioLines size={22} strokeWidth={1.4} /> : null}
        {asset.kind !== 'image' && <span className="asset-time">{fmtTime(asset.duration).slice(0, 5)}</span>}
        {asset.origin === 'generated' && <span className="asset-gen"><Sparkles size={10} /></span>}
        <button className="asset-add" onClick={add} aria-label={`Añadir ${asset.name} al timeline`} title="Añadir al timeline"><Plus size={13} /></button>
      </div>
      <div className="asset-meta">
        <span className="asset-name">{asset.name}</span>
        <small>
          {status === 'running' && <><Loader2 size={10} className="spin" /> Analizando</>}
          {status === 'error' && <><TriangleAlert size={10} /> Error de análisis</>}
          {status === 'ready' && asset.kind !== 'image' && (words ? `${words} palabras` : 'Sin voz')}
          {status === 'ready' && asset.kind === 'image' && 'Imagen'}
          {status === 'none' && project && (asset.kind === 'image' ? 'Imagen' : 'En espera')}
        </small>
      </div>
    </article>
  )
}

export function MediaPanel() {
  const project = useApp((s) => s.project)!
  const { set, fail, projects } = useApp()
  const dir = projects.find((p) => p.id === project.id)?.dir ?? ''
  const add = async () => {
    try {
      const paths = await rpc<string[]>('media.pick')
      if (paths.length) await rpc('media.import', project.id, paths)
    } catch (err) { fail(err) }
  }
  return (
    <div className="pane-body">
      <div className="pane-actions">
        <button className="btn grow" onClick={() => void add()}><Plus size={14} /> Importar</button>
        <button className="btn grow" onClick={() => set({ sheet: { kind: 'image' } })}><ImagePlus size={14} /> Generar</button>
      </div>
      {project.assets.length === 0 ? (
        <Empty icon={<AudioLines size={22} strokeWidth={1.5} />} title="Trae tu material"><p>Arrastra videos, audio o imágenes a esta ventana, o usa ⌘I. El audio aparece en la pestaña Audio.</p></Empty>
      ) : (
        <div className="asset-grid">{project.assets.filter((a) => a.kind !== 'audio' && !a.sceneId).map((a) => <AssetCard key={a.id} asset={a} dir={dir} />)}</div>
      )}
    </div>
  )
}
