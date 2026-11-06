import { useEffect, useRef, useState } from 'react'
import { Maximize2, Square } from 'lucide-react'
import { AGENT_ROLES } from '@shared/presets'
import type { Conversation, Job, Run } from '@shared/types'
import { rpc } from '../store'

type LiveRun = Run & { projectName?: string }

/** Mini ventana flotante mientras los agentes trabajan en segundo plano. */
export function Mini() {
  const [runs, setRuns] = useState<LiveRun[]>([])
  const [jobs, setJobs] = useState<Job[]>([])
  const [, tick] = useState(0)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const refresh = async () => {
      const snap = await rpc<{ runs: LiveRun[]; jobs: Job[] }>('system.snapshot')
      setRuns(snap.runs)
      setJobs(snap.jobs.filter((j) => j.status === 'running'))
    }
    void refresh()
    const off1 = window.montaje.on('agents:update', (_c: Conversation) => void refresh())
    const off2 = window.montaje.on('job:update', () => void refresh())
    const timer = setInterval(() => tick((n) => n + 1), 1000)
    return () => { off1(); off2(); clearInterval(timer) }
  }, [])

  useEffect(() => {
    const el = root.current
    if (!el) return
    const observer = new ResizeObserver(() => void rpc('window.miniResize', el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const run = runs[0]
  const working = run?.agents.filter((a) => a.status === 'working') ?? []
  const lead = working.find((a) => a.key !== 'director') ?? working[0]
  const job = jobs[0]
  const elapsed = run ? Math.floor((Date.now() - run.startedAt) / 1000) : 0
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`

  return (
    <div className="mini" ref={root}>
      <div className={`mini-orb ${run?.status === 'waiting' ? 'waiting' : run || job ? 'busy' : ''}`} />
      <div className="mini-body">
        {run ? (
          <>
            <strong>{run.status === 'waiting' ? 'Claude espera tu aprobación' : run.projectName}</strong>
            <span>{run.status === 'waiting' ? run.projectName : `${AGENT_ROLES[lead?.role ?? 'director']?.name ?? lead?.role}: ${lead?.activity ?? 'Trabajando'}`}</span>
            <div className="mini-agents">
              {run.agents.map((a) => (
                <i key={a.key} title={AGENT_ROLES[a.role]?.name ?? a.role} className={a.status} style={{ background: AGENT_ROLES[a.role]?.color ?? '#8e8e93' }} />
              ))}
              <small>{clock} · {run.edits} cambios</small>
            </div>
          </>
        ) : job ? (
          <>
            <strong>{job.title}</strong>
            <span>{job.detail ?? 'En curso'}</span>
            {job.progress >= 0 && <div className="mini-progress"><i style={{ width: `${job.progress * 100}%` }} /></div>}
          </>
        ) : (
          <>
            <strong>Todo listo</strong>
            <span>No hay trabajos en curso</span>
          </>
        )}
      </div>
      <div className="mini-actions">
        {run && <button aria-label="Detener" title="Detener" onClick={() => void rpc('agents.stop', run.projectId)}><Square size={12} fill="currentColor" /></button>}
        <button aria-label="Abrir Montaje" title="Abrir Montaje" onClick={() => void rpc('window.restore')}><Maximize2 size={13} /></button>
      </div>
    </div>
  )
}
