import { MAKER } from '../../shared/app-info'
import icon24 from '../brand/landing-24.svg'
import icon48 from '../brand/landing-48.svg'

/** The app's icon. Each size has its own drawing, so that its edges stay sharp. */
export function AppMark({ large = false }: { large?: boolean }) {
  const size = large ? 48 : 24
  return <img className="app-mark" src={large ? icon48 : icon24} width={size} height={size} alt="" />
}

/** Who made the app: an E inside a D, always with the words beside it. */
export function MakerMark() {
  return (
    <p className="made-by">
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 4H10A6 6 0 0 1 10 16H4ZM4 10H10" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
      <span>Made by {MAKER}</span>
    </p>
  )
}
