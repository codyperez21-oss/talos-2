import './polyfill'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from '../src/App'
import { boot, installFetch } from './boot'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '../src/styles.css'

installFetch()

const root = document.getElementById('root')
if (!root) throw new Error('missing root')
const base = import.meta.env.BASE_URL
const basename = !base || base === '/' ? undefined : base.replace(/\/$/, '')
createRoot(root).render(
  <StrictMode>
    <BrowserRouter basename={basename}>
      <App />
    </BrowserRouter>
  </StrictMode>,
)

boot().then(() => {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => undefined)
  }
}).catch(() => undefined)
