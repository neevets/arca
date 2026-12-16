import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import './styles.css'

// Browser version only: written as MODE so the desktop build drops the import.
if (import.meta.env.MODE === 'web') void import('./web/install').then((m) => m.install())

const root = document.getElementById('root')
if (!root) throw new Error('Falta el elemento raíz')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
