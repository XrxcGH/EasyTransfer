import { useEffect, useRef } from 'react'

/** A page of plain text, such as a license. */
export function TextPage({ title, text, onBack }: { title: string; text: string; onBack(): void }) {
  const top = useRef<HTMLHeadingElement>(null)
  useEffect(() => { top.current?.focus() }, [])
  return (
    <>
      <h1 ref={top} tabIndex={-1}>{title}</h1>
      <div className="buttons"><button onClick={onBack}>Back</button></div>
      <p className="text">{text}</p>
    </>
  )
}
