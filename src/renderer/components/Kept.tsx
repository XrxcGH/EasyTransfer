import { useRef, type ReactNode } from 'react'

/** Hides a screen instead of closing it, so that what the person entered is still there when they return. */
export function Kept({ shown, children }: { shown: boolean; children: ReactNode }) {
  const opened = useRef(false)
  opened.current ||= shown
  return opened.current ? <div className="kept" hidden={!shown}>{children}</div> : null
}
