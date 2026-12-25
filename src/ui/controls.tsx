import { useId, type KeyboardEvent, type ReactNode } from 'react'
import { touch } from '@/core/device'
import { events } from '@/core/events'
import { clamp } from '@/core/rng'

export const click = () => events.emit('ui:click', {})

export function Button({ children, onClick, first, className = '', disabled, ...rest }: { children: ReactNode; onClick: () => void; first?: boolean; className?: string; disabled?: boolean; [aria: `aria-${string}`]: unknown }) {
  return <button type="button" data-nav="" data-first={first || undefined} disabled={disabled} className={`btn ${className}`} onClick={() => { click(); onClick() }} {...rest}>{children}</button>
}

export interface Option<T> { value: T; label: string }
/** One of a few words. Left and right change it; the words can be clicked. */
export function Choice<T extends string | number | boolean>({ label, note, options, value, onChange, first }: { label: string; note?: string; options: Option<T>[]; value: T; onChange: (v: T) => void; first?: boolean }) {
  const id = useId(), at = options.findIndex((o) => o.value === value)
  const step = (d: number) => { const n = clamp(at + d, 0, options.length - 1); if (n !== at) { click(); onChange(options[n].value) } }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); onChange(options[(at + 1) % options.length].value) }
  }
  return (
    <div className="row" role="radiogroup" tabIndex={0} data-nav="" data-first={first || undefined} aria-labelledby={id} aria-activedescendant={`${id}-${at}`} onKeyDown={key}>
      <span className="row-label" id={id}>{label}{note && <small>{note}</small>}</span>
      <span className="row-options">
        {options.map((o, i) => (
          <span key={String(o.value)} id={`${id}-${i}`} role="radio" aria-checked={i === at} className="opt" onClick={() => { click(); onChange(o.value) }}>{o.label}</span>
        ))}
      </span>
    </div>
  )
}
export const ON_OFF: Option<boolean>[] = [{ value: false, label: 'Off' }, { value: true, label: 'On' }]

export function Slider({ label, note, min, max, step, value, format, onChange, first }: { label: string; note?: string; min: number; max: number; step: number; value: number; format: (v: number) => string; onChange: (v: number) => void; first?: boolean }) {
  const id = useId()
  const set = (v: number) => { const n = clamp(Math.round(v / step) * step, min, max); if (n !== value) onChange(+n.toFixed(4)) }
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); set(value - step) }
    else if (e.key === 'ArrowRight') { e.preventDefault(); set(value + step) }
  }
  return (
    <label className="row" htmlFor={id}>
      <span className="row-label">{label}{note && <small>{note}</small>}</span>
      <span className="row-slider" style={{ '--at': (value - min) / (max - min) } as React.CSSProperties}>
        <input id={id} type="range" data-nav="" data-first={first || undefined} min={min} max={max} step={step} value={value} aria-valuetext={format(value)} onKeyDown={key} onChange={(e) => onChange(+e.target.value)} />
        <output className="mono">{format(value)}</output>
      </span>
    </label>
  )
}

/** The keys that work on this screen, shown for whichever device was used last. A touch screen shows what can be tapped by itself. */
export function Hints({ items }: { items: [string, string][] }) {
  if (touch) return null
  return <p className="hints">{items.map(([k, what]) => <span key={k + what}><kbd>{k}</kbd>{what}</span>)}</p>
}
