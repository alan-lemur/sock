/*
  Saving and opening .sock files, plus autosave.

  In Chrome and Edge we use the File System Access API, so after the first
  "Save" later saves go straight back to the same file (like a desktop app).
  Other browsers fall back to downloading the file / picking it with an
  <input type="file">.

  Autosave keeps a copy in the browser's local storage every couple of
  seconds, so closing the tab by accident doesn't lose work.
*/
import { log } from '../app/store'
import { newDesign } from '../core/design'
import { FILE_EXTENSION, parseDesign, serializeDesign } from '../core/fileFormat'
import { isDirty, useDesign } from './designStore'

// Minimal types for the File System Access API (not in TypeScript's DOM types yet).
interface FileHandle {
  name: string
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void> }>
}
type PickerWindow = Window & {
  showSaveFilePicker?: (opts: object) => Promise<FileHandle>
  showOpenFilePicker?: (opts: object) => Promise<FileHandle[]>
}
const w = window as PickerWindow
const pickerTypes = [{ description: 'SOCK design', accept: { 'application/json': [FILE_EXTENSION] } }]

let currentHandle: FileHandle | null = null
const AUTOSAVE_KEY = 'sock.autosave'

const safeName = (name: string) => (name.replace(/[^\w\- ]+/g, '').trim() || 'design') + FILE_EXTENSION

function confirmDiscard(): boolean {
  return !isDirty(useDesign.getState()) || window.confirm('You have unsaved changes. Discard them?')
}

export function newDesignFile() {
  if (!confirmDiscard()) return
  currentHandle = null
  useDesign.getState().replaceDesign(newDesign(), null)
  log('New design.')
}

export async function saveDesign(saveAs = false) {
  const { design } = useDesign.getState()
  const text = serializeDesign(design)
  try {
    if (w.showSaveFilePicker) {
      if (!currentHandle || saveAs) {
        currentHandle = await w.showSaveFilePicker({ suggestedName: safeName(design.meta.name), types: pickerTypes })
      }
      const writable = await currentHandle.createWritable()
      await writable.write(text)
      await writable.close()
      useDesign.getState().markSaved(currentHandle.name)
      log(`Saved ${currentHandle.name}.`)
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const a = Object.assign(document.createElement('a'), { href: url, download: safeName(design.meta.name) })
      a.click()
      URL.revokeObjectURL(url)
      useDesign.getState().markSaved(a.download)
      log(`Downloaded ${a.download}.`)
    }
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return // user cancelled
    log(`Could not save: ${(err as Error).message}`, 'error')
  }
}

function loadText(text: string, fileName: string) {
  const result = parseDesign(text)
  if (!result.ok) {
    log(`Could not open ${fileName}: ${result.error}`, 'error')
    window.alert(result.error)
    return false
  }
  useDesign.getState().replaceDesign(result.design, fileName)
  log(`Opened ${fileName} (${result.design.parts.length} parts).`)
  result.warnings.forEach((wn) => log(wn, 'warn'))
  return true
}

export async function openDesign() {
  if (!confirmDiscard()) return
  try {
    if (w.showOpenFilePicker) {
      const [handle] = await w.showOpenFilePicker({ types: pickerTypes, multiple: false })
      const file = await handle.getFile()
      if (loadText(await file.text(), file.name)) currentHandle = handle
    } else {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: `${FILE_EXTENSION},application/json` })
      input.onchange = async () => {
        const file = input.files?.[0]
        if (file && loadText(await file.text(), file.name)) currentHandle = null
      }
      input.click()
    }
  } catch (err) {
    if ((err as DOMException)?.name === 'AbortError') return
    log(`Could not open: ${(err as Error).message}`, 'error')
  }
}

/** Restore the autosaved design (if any), then keep autosaving. Call once at startup. */
export function startAutosave() {
  try {
    const saved = localStorage.getItem(AUTOSAVE_KEY)
    if (saved) {
      const { fileName, text } = JSON.parse(saved) as { fileName: string | null; text: string }
      const result = parseDesign(text)
      if (result.ok && result.design.parts.length > 0) {
        useDesign.getState().replaceDesign(result.design, fileName)
        log(`Restored your last session (${result.design.parts.length} parts).`)
      }
    }
  } catch {
    // Storage blocked or damaged: start fresh.
  }

  let timer: number | undefined
  useDesign.subscribe((state, prev) => {
    if (state.design === prev.design) return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ fileName: state.fileName, text: serializeDesign(useDesign.getState().design) }))
      } catch {
        // Storage full or blocked: autosave is a convenience, so ignore.
      }
    }, 1500)
  })
}
