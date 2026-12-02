/*
  The design store: holds the design being edited, the selection, and the
  undo/redo history.

  How undo works: every change goes through edit(). It uses the Immer
  library to record a "patch" (what changed) and an "inverse patch" (how to
  change it back). Undo applies the inverse, redo applies the patch. This
  is much lighter than saving a full copy of the design on every change.

  Dragging a value continuously (scrubbing a number field) would create
  hundreds of tiny undo steps, so those edits pass a `mergeKey`, and all
  edits with the same key merge into one step until endMerge() is called.
*/
import { create } from 'zustand'
import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer'
import { newDesign, type Design } from '../core/design'

enablePatches()

const MAX_HISTORY = 300

interface HistoryEntry {
  label: string
  patches: Patch[]
  inverse: Patch[]
  mergeKey?: string
}

interface DesignState {
  design: Design
  /** Selected part ids; the last one is the "primary" selection. */
  selection: string[]
  past: HistoryEntry[]
  future: HistoryEntry[]
  openMergeKey: string | null
  /** Increases on every change; compared with savedRevision to know if there are unsaved changes. */
  revision: number
  savedRevision: number
  fileName: string | null

  edit: (label: string, recipe: (draft: Draft<Design>) => void, opts?: { mergeKey?: string }) => void
  endMerge: () => void
  undo: () => void
  redo: () => void
  select: (ids: string[], mode?: 'replace' | 'add' | 'toggle') => void
  replaceDesign: (design: Design, fileName: string | null) => void
  markSaved: (fileName: string | null) => void
}

const keepExisting = (selection: string[], design: Design) => {
  const ids = new Set(design.parts.map((p) => p.id))
  return selection.filter((id) => ids.has(id))
}

export const useDesign = create<DesignState>((set, get) => ({
  design: newDesign(),
  selection: [],
  past: [],
  future: [],
  openMergeKey: null,
  revision: 0,
  savedRevision: 0,
  fileName: null,

  edit: (label, recipe, opts) => {
    const { design, past, openMergeKey, revision } = get()
    const [next, patches, inverse] = produceWithPatches(design, recipe)
    if (patches.length === 0) return
    const last = past[past.length - 1]
    let newPast: HistoryEntry[]
    if (opts?.mergeKey && last && last.mergeKey === opts.mergeKey && openMergeKey === opts.mergeKey) {
      // Fold this change into the previous step.
      newPast = [...past.slice(0, -1), { ...last, patches: [...last.patches, ...patches], inverse: [...inverse, ...last.inverse] }]
    } else {
      newPast = [...past, { label, patches, inverse, mergeKey: opts?.mergeKey }].slice(-MAX_HISTORY)
    }
    set({
      design: next,
      past: newPast,
      future: [],
      openMergeKey: opts?.mergeKey ?? null,
      revision: revision + 1,
      selection: keepExisting(get().selection, next),
    })
  },

  endMerge: () => set({ openMergeKey: null }),

  undo: () => {
    const { past, future, design, revision } = get()
    const entry = past[past.length - 1]
    if (!entry) return
    const next = applyPatches(design, entry.inverse)
    set({ design: next, past: past.slice(0, -1), future: [...future, entry], openMergeKey: null, revision: revision + 1, selection: keepExisting(get().selection, next) })
  },

  redo: () => {
    const { past, future, design, revision } = get()
    const entry = future[future.length - 1]
    if (!entry) return
    const next = applyPatches(design, entry.patches)
    set({ design: next, past: [...past, entry], future: future.slice(0, -1), openMergeKey: null, revision: revision + 1, selection: keepExisting(get().selection, next) })
  },

  select: (ids, mode = 'replace') => {
    const current = get().selection
    if (mode === 'replace') set({ selection: ids })
    else if (mode === 'add') set({ selection: [...current.filter((id) => !ids.includes(id)), ...ids] })
    else {
      const toggled = current.filter((id) => !ids.includes(id))
      set({ selection: [...toggled, ...ids.filter((id) => !current.includes(id))] })
    }
  },

  replaceDesign: (design, fileName) =>
    set({ design, fileName, selection: [], past: [], future: [], openMergeKey: null, revision: 0, savedRevision: 0 }),

  markSaved: (fileName) => set((s) => ({ savedRevision: s.revision, fileName })),
}))

export const isDirty = (s: Pick<DesignState, 'revision' | 'savedRevision'>) => s.revision !== s.savedRevision
