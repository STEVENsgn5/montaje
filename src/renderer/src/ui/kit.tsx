import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, X } from 'lucide-react'

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.id} role="tab" aria-selected={value === o.id} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  )
}

export function Sheet({ title, subtitle, onClose, children, footer, wide }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  return (
    <div className="sheet-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`sheet ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <header className="sheet-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><X size={16} /></button>
        </header>
        <div className="sheet-body">{children}</div>
        {footer && <footer className="sheet-foot">{footer}</footer>}
      </div>
    </div>
  )
}

export interface PickOption { id: string; label: string; detail?: string; color?: string; preview?: ReactNode }

export function Picker({ label, icon, value, options, placeholder, onChange, up }: { label?: string; icon?: ReactNode; value?: string; options: PickOption[]; placeholder: string; onChange: (id: string | undefined) => void; up?: boolean }) {
  const [open, setOpen] = useState(false)
  const [hovered, setHovered] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])
  const current = options.find((o) => o.id === value)
  return (
    <div className="picker" ref={ref}>
      <button className={`chip ${current ? 'active' : ''}`} onClick={() => setOpen(!open)} title={label}>
        {current?.color ? <span className="dot" style={{ background: current.color }} /> : icon}
        <span className="chip-label">{current?.label ?? placeholder}</span>
        <ChevronDown size={11} />
      </button>
      {open && (
        <div className={`menu-wrap ${up ? 'up' : ''}`} onMouseLeave={() => setHovered(null)}>
          {options.find((o) => o.id === hovered)?.preview && <div className="menu-preview" key={hovered}>{options.find((o) => o.id === hovered)?.preview}</div>}
          <div className="menu">
          {label && <div className="menu-title">{label}</div>}
          {!options.some((o) => o.id === placeholder) && placeholder.startsWith('Sin') && (
            <button onClick={() => { onChange(undefined); setOpen(false) }}><span className="menu-check">{!value && <Check size={12} />}</span>{placeholder}</button>
          )}
          {options.map((o) => (
            <button key={o.id} onMouseEnter={() => setHovered(o.id)} onFocus={() => setHovered(o.id)} onClick={() => { onChange(o.id); setOpen(false) }}>
              <span className="menu-check">{o.id === value && <Check size={12} />}</span>
              <span className="menu-text">
                <span>{o.label}</span>
                {o.detail && <small>{o.detail}</small>}
              </span>
            </button>
          ))}
          </div>
        </div>
      )}
    </div>
  )
}

export function Slider({ label, value, min, max, step, format, hint, onInput, onCommit }: { label: string; value: number; min: number; max: number; step: number; format?: (v: number) => string; hint?: string; onInput: (v: number) => void; onCommit: (v: number) => void }) {
  return (
    <label className="slider">
      <span className="slider-head"><span>{label}</span><output>{format ? format(value) : value.toFixed(2)}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        onChange={(e) => onInput(+e.target.value)} onPointerUp={(e) => onCommit(+(e.target as HTMLInputElement).value)} onKeyUp={(e) => onCommit(+(e.target as HTMLInputElement).value)} />
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  )
}

export function Toggle({ checked, onChange, label, detail }: { checked: boolean; onChange: (v: boolean) => void; label: string; detail?: string }) {
  return (
    <label className="toggle-row">
      <span><span>{label}</span>{detail && <small>{detail}</small>}</span>
      <span className={`toggle ${checked ? 'on' : ''}`}>
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <i />
      </span>
    </label>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  )
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      {children}
    </div>
  )
}

export const timeAgo = (at: number): string => {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'ahora'
  const m = Math.round(s / 60)
  if (m < 60) return `hace ${m} min`
  const h = Math.round(m / 60)
  if (h < 24) return `hace ${h} h`
  return new Date(at).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })
}
