import { APP_NAME, GROUNDWORK_LINE, GROUNDWORK_URL } from '../../shared/app-info'
import type { Api } from '../../shared/ipc'

/** The app's own mark: an open square, and its copy. Temporary until an icon is chosen. */
export function AppMark() {
  return (
    <svg className="app-mark" viewBox="0 0 100 100" aria-hidden="true">
      <path d="M62,28 V12 H12 V62 H28" fill="none" stroke="currentColor" strokeWidth="10" />
      <rect className="app-mark-copy" x="42" y="42" width="46" height="46" />
    </svg>
  )
}

/** The Groundwork mark. Geometry from Groundwork-Brand logos/, unchanged. */
export function Endorsement({ api }: { api: Api }) {
  return (
    <button className="gw-endorse" aria-label={`A Groundwork Robotics project: groundworkrobotics.org, opens in your browser`}
      title={`${APP_NAME}, a Groundwork Robotics project`} onClick={() => void api.openLink(GROUNDWORK_URL)}>
      <svg className="gw-mark" viewBox="0 0 100 100" aria-hidden="true">
        <path d="M50,18 V46 M5,46 H95 M20,64 H80 M35,82 H65" fill="none" stroke="currentColor" strokeWidth="10" />
      </svg>
      <span className="gw-endorse-line">{GROUNDWORK_LINE}</span>
    </button>
  )
}
