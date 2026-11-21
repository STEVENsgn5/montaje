// Atajos de teclado con la distribución de CapCut. Los que pasan por el menú (⌘Z, ⌘N, ⌘I...) se atienden en store.ts.
import { clipEnd, editPoints, findClip, mainTrack, projectDuration } from '@shared/timeline'
import type { Clip, OpCall, Project } from '@shared/types'
import { player } from '../engine/player'
import { isTyping, useApp } from '../store'

export interface Shortcut { keys: string; label: string }

/** Lo que muestra la guía de atajos. Solo aparecen los que RawCut tiene implementados. */
export const SHORTCUT_GROUPS: { title: string; items: Shortcut[] }[] = [
  {
    title: 'Reproducción',
    items: [
      { keys: 'Espacio', label: 'Reproducir o pausar' },
      { keys: 'J / K / L', label: 'Hacia atrás, pausa, hacia adelante (repite para ir más rápido)' },
      { keys: '← / →', label: 'Fotograma anterior o siguiente' },
      { keys: '⇧← / ⇧→', label: 'Cinco fotogramas' },
      { keys: '↑ / ↓', label: 'Punto de edición anterior o siguiente' },
      { keys: 'Inicio / Fin', label: 'Ir al principio o al final' },
      { keys: '⌃⌘F', label: 'Reproductor en pantalla completa' }
    ]
  },
  {
    title: 'Edición',
    items: [
      { keys: '⌘B', label: 'Dividir en el cabezal' },
      { keys: '⌘⇧B', label: 'Dividir todas las pistas' },
      { keys: 'Q', label: 'Borrar a la izquierda del cabezal' },
      { keys: 'W', label: 'Borrar a la derecha del cabezal' },
      { keys: 'Supr', label: 'Borrar la selección' },
      { keys: '⌘⇧D', label: 'Borrar y cerrar el hueco' },
      { keys: '⌘C / ⌘X / ⌘V', label: 'Copiar, cortar y pegar en el cabezal' },
      { keys: '⌘D', label: 'Duplicar' },
      { keys: '⌘Z / ⌘⇧Z', label: 'Deshacer y rehacer' },
      { keys: 'V', label: 'Activar o desactivar el clip' },
      { keys: '⌥← / ⌥→', label: 'Mover el clip un fotograma' },
      { keys: '⌘↑ / ⌘↓', label: 'Subir o bajar el clip de pista' },
      { keys: 'R', label: 'Girar 90°' },
      { keys: '⌘T', label: 'Añadir texto' }
    ]
  },
  {
    title: 'Selección y herramientas',
    items: [
      { keys: 'A', label: 'Modo selección' },
      { keys: 'B', label: 'Modo corte' },
      { keys: '⌘A', label: 'Seleccionar todo' },
      { keys: '[ / ]', label: 'Seleccionar lo que está a la izquierda o derecha del cabezal' },
      { keys: '⌥X / Esc', label: 'Quitar la selección' },
      { keys: 'P', label: 'Imán de la pista principal' },
      { keys: 'N', label: 'Ajuste automático' }
    ]
  },
  {
    title: 'Vista y proyecto',
    items: [
      { keys: '⌘+ / ⌘-', label: 'Acercar o alejar la línea de tiempo' },
      { keys: '⇧Z', label: 'Ajustar la línea de tiempo a la ventana' },
      { keys: '⌘R', label: 'Abrir velocidad' },
      { keys: '⌘E', label: 'Abrir filtros' },
      { keys: '⌘N', label: 'Nuevo proyecto' },
      { keys: '⌘I', label: 'Importar medios' },
      { keys: '⌘⇧E', label: 'Exportar' },
      { keys: '⌘/', label: 'Ver estos atajos' }
    ]
  }
]

/** Acciones que la línea de tiempo registra al montarse (zoom y ajuste). */
export const timelineActions = { zoom: (_factor: number) => {}, fit: () => {} }

let clipboard: (Clip & { trackId: string })[] = []

const state = () => useApp.getState()

function trackOf(p: Project, clipId: string) {
  const found = findClip(p, clipId)
  return found ? p.tracks[found.trackIndex] : undefined
}

/** El clip que un atajo modifica: el seleccionado si pasa por el cabezal; si no, el de la pista principal. */
function clipAtPlayhead(p: Project): Clip | undefined {
  const t = player.time
  const { selection } = state()
  const selected = selection ? findClip(p, selection)?.clip : undefined
  if (selected && t > selected.start && t < clipEnd(selected)) return selected
  return mainTrack(p)?.clips.find((c) => t > c.start && t < clipEnd(c))
}

const edit = (calls: OpCall[], label: string) => void state().edit(calls, label)

function deleteSide(p: Project, side: 'left' | 'right') {
  const clip = clipAtPlayhead(p)
  if (!clip) return state().notify('No hay un clip bajo el cabezal')
  const t = player.time
  const onMain = trackOf(p, clip.id)?.id === mainTrack(p)?.id
  if (onMain && state().magnet) {
    const range = side === 'left' ? { s: clip.start, e: t } : { s: t, e: clipEnd(clip) }
    edit([{ op: 'remove_ranges', args: { ranges: [range] } }], side === 'left' ? 'Borrar a la izquierda' : 'Borrar a la derecha')
    if (side === 'left') player.seek(clip.start)
  } else {
    edit([{ op: 'trim_clip', args: side === 'left' ? { clipId: clip.id, start: t } : { clipId: clip.id, end: t } }], side === 'left' ? 'Borrar a la izquierda' : 'Borrar a la derecha')
  }
}

function deleteSelected(p: Project, forceRipple: boolean) {
  const { selected, magnet } = state()
  if (!selected.length) return
  const main = mainTrack(p)?.id
  const ripple = forceRipple || (magnet && selected.every((id) => trackOf(p, id)?.id === main))
  edit([{ op: 'delete_clips', args: { clipIds: selected, ripple } }], selected.length > 1 ? `Borrar ${selected.length} clips` : 'Borrar clip')
  state().select([])
}

function copySelection(p: Project): boolean {
  const { selected } = state()
  if (!selected.length) return false
  clipboard = selected.flatMap((id) => {
    const track = trackOf(p, id)
    const clip = findClip(p, id)?.clip
    return clip && track ? [{ ...JSON.parse(JSON.stringify(clip)), trackId: track.id }] : []
  })
  return true
}

function pickNeighbourTrack(p: Project, clipId: string, direction: 1 | -1): string | undefined {
  const found = findClip(p, clipId)
  if (!found) return undefined
  const kind = p.tracks[found.trackIndex].kind
  for (let i = found.trackIndex + direction; i >= 0 && i < p.tracks.length; i += direction) {
    const t = p.tracks[i]
    if (t.kind !== kind || t.locked) continue
    const clip = found.clip
    if (!t.clips.some((c) => clip.start < clipEnd(c) && clipEnd(clip) > c.start)) return t.id
  }
  return undefined
}

export function handleEditorKey(e: KeyboardEvent) {
  if (isTyping(e.target)) return
  const s = state()
  const p = s.project
  if (!p || s.sheet) return
  const fps = p.format.fps
  const mod = e.metaKey || e.ctrlKey
  const key = e.key.toLowerCase()
  const primary = s.selection ? findClip(p, s.selection)?.clip : undefined
  const handled = (fn: () => void) => {
    e.preventDefault()
    fn()
  }

  if (mod && key === '/') return handled(() => s.set({ sheet: 'shortcuts' }))
  if (mod && (key === '=' || key === '+')) return handled(() => timelineActions.zoom(1.4))
  if (mod && key === '-') return handled(() => timelineActions.zoom(1 / 1.4))
  if (mod && key === 'b') return handled(() => {
    if (e.shiftKey) return edit([{ op: 'split_clip', args: { time: player.time } }], 'Dividir todas las pistas')
    const clip = clipAtPlayhead(p)
    if (!clip) return s.notify('No hay un clip bajo el cabezal')
    edit([{ op: 'split_clip', args: { time: player.time, clipId: clip.id } }], 'Dividir')
  })
  if (mod && key === 'd') return handled(() => {
    if (e.shiftKey) return deleteSelected(p, true)
    if (!copySelection(p)) return
    const end = Math.max(...clipboard.map((c) => clipEnd(c)))
    edit([{ op: 'paste_clips', args: { clips: clipboard, start: end } }], 'Duplicar')
  })
  if (mod && key === 't') return handled(() => edit([{ op: 'add_text', args: { text: 'Texto', start: player.time, duration: 3 } }], 'Añadir texto'))
  if (mod && key === 'r') return handled(() => s.set({ rightTab: 'inspector', inspectorTab: 'speed' }))
  if (mod && key === 'e' && !e.shiftKey) return handled(() => s.set({ leftTab: 'filters' }))
  if (mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return handled(() => {
    if (!primary) return
    const target = pickNeighbourTrack(p, primary.id, e.key === 'ArrowUp' ? 1 : -1)
    if (!target) return s.notify('No hay otra pista libre en esa dirección')
    edit([{ op: 'move_clip', args: { clipId: primary.id, trackId: target } }], 'Cambiar de pista')
  })
  if (mod) return

  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return handled(() => {
    if (!primary) return
    const start = Math.max(0, primary.start + (e.key === 'ArrowLeft' ? -1 : 1) / fps)
    edit([{ op: 'move_clip', args: { clipId: primary.id, start } }], 'Mover un fotograma')
  })
  if (e.altKey && e.code === 'KeyX') return handled(() => s.select([]))

  switch (e.key) {
    case ' ': return handled(() => player.toggle())
    case 'ArrowLeft': return handled(() => player.seek(player.time - (e.shiftKey ? 5 : 1) / fps))
    case 'ArrowRight': return handled(() => player.seek(player.time + (e.shiftKey ? 5 : 1) / fps))
    case 'ArrowUp': return handled(() => player.seek([...editPoints(p)].reverse().find((x) => x < player.time - 1e-3) ?? 0))
    case 'ArrowDown': return handled(() => player.seek(editPoints(p).find((x) => x > player.time + 1e-3) ?? projectDuration(p)))
    case 'Home': return handled(() => player.seek(0))
    case 'End': return handled(() => player.seek(projectDuration(p)))
    case 'Escape': return handled(() => s.select([]))
    case 'Delete':
    case 'Backspace': return handled(() => deleteSelected(p, false))
    case '[':
    case ']': return handled(() => {
      const left = e.key === '['
      const ids = p.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.filter((c) => (left ? c.start < player.time : clipEnd(c) > player.time)).map((c) => c.id))
      s.select(ids)
    })
  }
  switch (key) {
    case 'j': return handled(() => player.shuttle(-1))
    case 'k': return handled(() => player.pause())
    case 'l': return handled(() => player.shuttle(1))
    case 'q': return handled(() => deleteSide(p, 'left'))
    case 'w': return handled(() => deleteSide(p, 'right'))
    case 'a': return handled(() => s.set({ tool: 'select' }))
    case 'b': return handled(() => s.set({ tool: 'blade' }))
    case 'p': return handled(() => { s.set({ magnet: !s.magnet }); s.notify(s.magnet ? 'Imán de la pista principal desactivado' : 'Imán de la pista principal activado') })
    case 'n': return handled(() => { s.set({ snap: !s.snap }); s.notify(s.snap ? 'Ajuste automático desactivado' : 'Ajuste automático activado') })
    case 'z': if (e.shiftKey) return handled(() => timelineActions.fit()); return
    case 'v': return handled(() => {
      if (!s.selected.length) return
      const clips = s.selected.map((id) => findClip(p, id)?.clip).filter(Boolean) as Clip[]
      const off = !clips.every((c) => c.disabled)
      edit(clips.map((c) => ({ op: 'update_clip', args: { clipId: c.id, patch: { disabled: off ? true : null } } })), off ? 'Desactivar clip' : 'Activar clip')
    })
    case 'r': return handled(() => {
      if (!primary || (primary.type !== 'video' && primary.type !== 'image')) return
      edit([{ op: 'set_transform', args: { clipId: primary.id, rotation: ((primary.transform.rotation + 90 + 180) % 360) - 180 } }], 'Girar 90°')
    })
  }
}

/** ⌘C, ⌘X y ⌘V llegan como eventos del portapapeles porque el menú los atiende primero. */
export function handleClipboard(kind: 'copy' | 'cut' | 'paste', e: ClipboardEvent) {
  if (isTyping(e.target) || isTyping(document.activeElement)) return
  const s = state()
  const p = s.project
  if (!p) return
  if (kind === 'paste') {
    if (!clipboard.length) return
    e.preventDefault()
    edit([{ op: 'paste_clips', args: { clips: clipboard, start: player.time } }], clipboard.length > 1 ? `Pegar ${clipboard.length} clips` : 'Pegar clip')
    return
  }
  if (!copySelection(p)) return
  e.preventDefault()
  if (kind === 'cut') deleteSelected(p, false)
  else s.notify(clipboard.length > 1 ? `${clipboard.length} clips copiados` : 'Clip copiado')
}
