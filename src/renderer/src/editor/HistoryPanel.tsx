import { useEffect, useState } from 'react'
import { Bookmark, History, RotateCcw } from 'lucide-react'
import { AGENT_ROLES } from '@shared/presets'
import { rpc, useApp } from '../store'
import { Empty, timeAgo } from '../ui/kit'

const colorFor = (author: string) => Object.values(AGENT_ROLES).find((r) => r.name === author)?.color ?? (author === 'Tú' ? '#f5f5f7' : '#8e8e93')

export function HistoryPanel() {
  const project = useApp((s) => s.project)!
  const history = useApp((s) => s.history)
  const { set, fail, notify } = useApp()
  const [hover, setHover] = useState<string | null>(null)

  useEffect(() => {
    void rpc('projects.history', project.id).then((h) => set({ history: h as typeof history }))
    // Se carga una vez al abrir; luego llegan las entradas por evento.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  if (!history.length) {
    return <div className="pane-body"><Empty icon={<History size={22} strokeWidth={1.5} />} title="Sin cambios todavía"><p>Cada acción tuya o de un agente queda aquí y se puede revertir.</p></Empty></div>
  }
  const restore = async (id: string, label: string) => {
    try {
      await rpc('projects.restore', project.id, id)
      notify(`Volviste a antes de: ${label}`)
    } catch (err) { fail(err) }
  }
  return (
    <div className="pane-body history">
      {history.map((e) => (
        <div key={e.id} className={`history-row ${e.kind}`} onMouseEnter={() => setHover(e.id)} onMouseLeave={() => setHover(null)}>
          <i style={{ background: colorFor(e.author) }} />
          <div className="grow">
            <span>{e.kind === 'checkpoint' && <Bookmark size={11} />} {e.label}</span>
            <small>{e.author} · {timeAgo(e.at)}</small>
          </div>
          {hover === e.id && <button className="icon-btn" title="Volver a antes de este cambio" aria-label="Volver a antes de este cambio" onClick={() => void restore(e.id, e.label)}><RotateCcw size={13} /></button>}
        </div>
      ))}
    </div>
  )
}
