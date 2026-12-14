import '@fontsource-variable/inter'
import './tokens.css'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { applyTheme } from './theme.ts'

function failed() {
  window.dispatchEvent(new Event('install-failed'))
}

// Registration resolves before the worker has finished precaching its shell.
function watchInstallation(registration: ServiceWorkerRegistration) {
  function installed(this: ServiceWorker) {
    if (this.state === 'redundant') failed()
  }
  function watch() {
    registration.installing?.addEventListener('statechange', installed, { once: true })
  }
  registration.addEventListener('updatefound', watch)
  watch()
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void registration.update().catch(() => {})
  })
}

function Root() {
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    let updating = !!navigator.serviceWorker.controller
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updating) window.dispatchEvent(new Event('app-update'))
      updating = !!navigator.serviceWorker.controller
    })
    navigator.serviceWorker.register('/sw.js').then(watchInstallation).catch(failed)
  }, [])
  return <App />
}

applyTheme(localStorage.getItem('talaria.theme'))

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root element')

// Keep the installed app's surface behind the keyboard while Android slides it into view.
const keyboard = (navigator as Navigator & { virtualKeyboard?: { overlaysContent: boolean } })
  .virtualKeyboard
if (keyboard && matchMedia('(display-mode: standalone) and (any-pointer: coarse)').matches) {
  keyboard.overlaysContent = true
  document.documentElement.style.setProperty('--keyboard-height', 'env(keyboard-inset-height, 0px)')
  // Keep focused inputs visible as dialogs and conversations shrink.
  new ResizeObserver(() => {
    const field = document.activeElement
    if (field instanceof HTMLInputElement) field.scrollIntoView({ block: 'nearest' })
  }).observe(root)
}

createRoot(root).render(<Root />)
