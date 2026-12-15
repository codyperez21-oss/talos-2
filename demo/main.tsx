import './polyfill'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { App } from '../src/App'
import { boot } from './boot'
import '@fontsource/cinzel/500.css'
import '@fontsource/outfit/400.css'
import '@fontsource/outfit/500.css'
import '@fontsource/outfit/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '../src/styles.css'

const root = document.getElementById('root')
if (!root) throw new Error('missing root')
root.textContent = 'Opening the house'

boot().then(() => {
  root.replaceChildren()
  const base = import.meta.env.BASE_URL
  const basename = !base || base === '/' ? undefined : base.replace(/\/$/, '')
  createRoot(root).render(
    <StrictMode>
      <BrowserRouter basename={basename}>
        <App />
      </BrowserRouter>
    </StrictMode>,
  )
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => undefined)
  }
}).catch((error: unknown) => {
  root.textContent = error instanceof Error ? error.message : 'The demo could not open.'
})
