import type { KeyboardEvent, ReactNode } from 'react'

export function Tabs<T extends string>({ names, selected, onSelect, label, children }: {
  names: readonly T[]; selected: T; onSelect(name: T): void; label: string; children: ReactNode
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const next = names[(names.indexOf(selected) + step + names.length) % names.length]!
    onSelect(next)
    e.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus()
  }
  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {names.map((name) => (
          <button key={name} id={`tab-${name}`} role="tab" aria-selected={name === selected} aria-controls="tab-panel" tabIndex={name === selected ? 0 : -1}
            onClick={() => { onSelect(name) }}>{name}</button>
        ))}
      </div>
      <div className="panel" id="tab-panel" role="tabpanel" aria-labelledby={`tab-${selected}`}>{children}</div>
    </>
  )
}
