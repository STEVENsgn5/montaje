import { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Scissors, Search } from 'lucide-react'
import { player } from '../engine/player'
import { rpc, useApp } from '../store'
import { Empty } from '../ui/kit'

interface Word { w: string; s: number; e: number; clipId: string }

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')

/** Editar el video como un documento: seleccionas palabras y las cortas. */
export function TranscriptPanel() {
  const project = useApp((s) => s.project)!
  const { edit, fail } = useApp()
  const [words, setWords] = useState<Word[]>([])
  const [range, setRange] = useState<[number, number] | null>(null)
  const [query, setQuery] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const dragging = useRef<number | null>(null)
  const lastActive = useRef(-1)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => {
      void rpc<Word[]>('media.timelineWords', project.id).then((w) => { if (alive) { setWords(w); setRange(null) } }).catch(fail)
    }, 150)
    return () => { alive = false; clearTimeout(timer) }
  }, [project.tracks, project.assets, project.id, fail])

  useEffect(() => player.onTime((t) => {
    const index = words.findIndex((w) => t >= w.s && t < w.e)
    if (index === lastActive.current) return
    const root = box.current
    root?.querySelector('.word.now')?.classList.remove('now')
    if (index >= 0) {
      const el = root?.querySelector(`[data-i="${index}"]`)
      el?.classList.add('now')
      if (player.playing) el?.scrollIntoView({ block: 'nearest' })
    }
    lastActive.current = index
  }), [words])

  const hits = useMemo(() => {
    const q = norm(query.trim())
    if (!q) return new Set<number>()
    const out = new Set<number>()
    words.forEach((w, i) => { if (norm(w.w).includes(q)) out.add(i) })
    return out
  }, [query, words])

  const paragraphs = useMemo(() => {
    const out: { from: number; to: number }[] = []
    let from = 0
    for (let i = 0; i < words.length; i++) {
      const gap = i + 1 < words.length ? words[i + 1].s - words[i].e : 9
      if ((/[.!?…]$/.test(words[i].w) && i - from > 18) || gap > 1.2) {
        out.push({ from, to: i })
        from = i + 1
      }
    }
    return out
  }, [words])

  const cut = () => {
    if (!range) return
    const [a, b] = range[0] <= range[1] ? range : [range[1], range[0]]
    void edit([{ op: 'remove_ranges', args: { ranges: [{ s: words[a].s - 0.02, e: words[b].e + 0.02 }] } }], `Cortar "${words.slice(a, b + 1).map((w) => w.w).join(' ').slice(0, 36)}"`)
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && range && !(e.target as HTMLElement).matches('input,textarea')) {
        e.preventDefault()
        e.stopPropagation()
        cut()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  if (!words.length) {
    return <div className="pane-body"><Empty icon={<FileText size={22} strokeWidth={1.5} />} title="Sin palabras en el corte"><p>Añade al timeline un video con voz. La transcripción se genera sola al importarlo.</p></Empty></div>
  }

  const sel = range ? (range[0] <= range[1] ? range : [range[1], range[0]]) : null

  return (
    <div className="pane-body transcript">
      <div className="search-box">
        <Search size={13} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Buscar en ${words.length} palabras`} aria-label="Buscar en la transcripción" />
      </div>
      <div className="transcript-text" ref={box} onPointerUp={() => { dragging.current = null }}>
        {paragraphs.map((p) => (
          <p key={p.from}>
            {words.slice(p.from, p.to + 1).map((w, k) => {
              const i = p.from + k
              const inSel = sel && i >= sel[0] && i <= sel[1]
              return (
                <span key={i} data-i={i} className={`word ${inSel ? 'sel' : ''} ${hits.has(i) ? 'hit' : ''}`}
                  onPointerDown={() => { dragging.current = i; setRange([i, i]); player.seek(w.s) }}
                  onPointerEnter={() => { if (dragging.current !== null) setRange([dragging.current, i]) }}>
                  {w.w}{' '}
                </span>
              )
            })}
          </p>
        ))}
      </div>
      {sel && (
        <div className="transcript-bar">
          <span>{sel[1] - sel[0] + 1} {sel[1] === sel[0] ? 'palabra' : 'palabras'}</span>
          <button className="btn small primary" onClick={cut}><Scissors size={12} /> Cortar del video</button>
        </div>
      )}
    </div>
  )
}
