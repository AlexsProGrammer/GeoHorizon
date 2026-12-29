import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/700.css'
import './index.css'
import App from './App.tsx'
import { loadNight } from './services/night'

// Before the first paint: no bright page at night.
document.documentElement.dataset.night = loadNight()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Lets the app open without a connection. Only over HTTPS or on localhost.
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').then(async () => {
    const worker = (await navigator.serviceWorker.ready).active
    // What this first visit loaded before the worker could see it.
    const loaded = performance.getEntriesByType('resource').map((entry) => entry.name)
    worker?.postMessage([location.pathname, ...loaded])
  }).catch(() => {})
}
