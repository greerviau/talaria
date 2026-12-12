import '@fontsource-variable/inter'
import './tokens.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')
createRoot(root).render(<App />)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const updating = !!navigator.serviceWorker.controller
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (updating) window.dispatchEvent(new Event('app-update'))
  })
  navigator.serviceWorker
    .register('/sw.js')
    .then((registration) => {
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) void registration.update().catch(() => {})
      })
    })
    .catch(() => window.dispatchEvent(new Event('install-failed')))
}
