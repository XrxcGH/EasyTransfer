import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Bridge } from '../shared/ipc'
import { createApi } from './api'
import { App } from './App'
import './brand/fonts.css'
import './brand/tokens.css'
import './styles.css'

const { bridge } = window as unknown as { bridge: Bridge }
createRoot(document.getElementById('root')!).render(<StrictMode><App api={createApi(bridge)} /></StrictMode>)
