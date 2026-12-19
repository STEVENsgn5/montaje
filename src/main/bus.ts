// Difusión de eventos a todas las ventanas y registro de trabajos en segundo plano.
import { BrowserWindow } from 'electron'
import type { Job } from '@shared/types'
import { log } from './log'
import { shortId } from './paths'

export function broadcast(channel: string, payload: unknown) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}

const jobs = new Map<string, Job>()
const listeners = new Set<() => void>()
export const onJobsChanged = (fn: () => void) => { listeners.add(fn) }

function publish(job: Job) {
  broadcast('job:update', job)
  listeners.forEach((fn) => fn())
}

export const allJobs = (): Job[] => [...jobs.values()]
export const runningJobs = (): Job[] => allJobs().filter((j) => j.status === 'running')

export function startJob(kind: Job['kind'], title: string, projectId?: string) {
  const job: Job = { id: shortId(), kind, title, projectId, progress: -1, status: 'running' }
  jobs.set(job.id, job)
  publish(job)
  let last = 0
  return {
    id: job.id,
    progress(value: number, detail?: string) {
      job.progress = value
      if (detail) job.detail = detail
      const now = Date.now()
      if (now - last > 120) { last = now; publish(job) }
    },
    detail(detail: string) { job.detail = detail; publish(job) },
    done(outPath?: string) {
      job.status = 'done'
      job.progress = 1
      job.outPath = outPath
      publish(job)
      setTimeout(() => jobs.delete(job.id), 120_000)
    },
    fail(detail: string) {
      log('ERROR', `Falló el trabajo «${job.title}»`, detail)
      job.status = 'error'
      job.detail = detail
      publish(job)
      setTimeout(() => jobs.delete(job.id), 120_000)
    }
  }
}
