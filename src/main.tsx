/*
  Entry point: the browser loads index.html, which loads this file.
  It applies the theme, restores any autosaved design, and mounts the app.
*/
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from './app/AppShell'
import { log } from './app/store'
import { startAutosave } from './editor/fileIO'
import './ui/theme.css'

document.documentElement.dataset.theme = 'dark'
log('SOCK started. Pick a part in the Parts Library, then click in the view to place it.')
startAutosave()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppShell />
  </StrictMode>,
)
