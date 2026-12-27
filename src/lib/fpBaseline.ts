/**
 * A saved fingerprint to compare later runs against, e.g. after switching proxy, browser
 * profile or anti-detect settings. Kept in this browser's localStorage only, and only
 * when the visitor asks for it.
 */
import type { FieldId, FieldValue, Fingerprint, FpItem, ItemId } from './fingerprint'

const KEY = 'fp-baseline'
const VERSION = 1

export interface BaselineItem {
  id: ItemId
  hash?: string
  fields: Array<[FieldId, FieldValue]>
  fonts?: string[]
}

export interface Baseline {
  v: number
  savedAt: number
  /** Combined fingerprint ID at the time of saving */
  id: string
  items: BaselineItem[]
}

/** What is kept of a run: the displayed values and per-item hashes, not the canvas image or raw inputs */
export function toBaseline(fp: Fingerprint, now = Date.now()): Baseline {
  return {
    v: VERSION,
    savedAt: now,
    id: fp.id,
    items: fp.items.map((it) => ({ id: it.id, hash: it.hash, fields: it.fields, ...(it.fonts ? { fonts: it.fonts } : {}) })),
  }
}

export function loadBaseline(): Baseline | null {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Baseline | null
    return b && b.v === VERSION && typeof b.id === 'string' && Array.isArray(b.items) ? b : null
  } catch {
    return null
  }
}

/** Returns false when the browser refuses to store it (private mode, storage disabled or full) */
export function saveBaseline(b: Baseline | null): boolean {
  try {
    if (b) localStorage.setItem(KEY, JSON.stringify(b))
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

export interface ItemDiff {
  id: ItemId
  /** The current run randomizes this item, so a difference here says nothing about the setup */
  noise: boolean
  /** Fields whose value differs, with the baseline value */
  fields: Map<FieldId, FieldValue | undefined>
  fontsAdded: string[]
  fontsRemoved: string[]
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function diffItem(cur: FpItem, base: BaselineItem | undefined): ItemDiff | null {
  // An item the baseline does not have (saved by an older version of the page) cannot be compared
  if (!base) return null
  const fields = new Map<FieldId, FieldValue | undefined>()
  const was = new Map(base.fields)
  for (const [f, v] of cur.fields) if (!same(v, was.get(f))) fields.set(f, was.get(f))
  const now = new Set(cur.fonts ?? [])
  const before = new Set(base.fonts ?? [])
  const fontsAdded = [...now].filter((f) => !before.has(f))
  const fontsRemoved = [...before].filter((f) => !now.has(f))
  // The hash covers the raw input, which can change without any displayed field changing
  const changed = (cur.hash ?? null) !== (base.hash ?? null) || fields.size > 0 || fontsAdded.length > 0 || fontsRemoved.length > 0
  return changed ? { id: cur.id, noise: cur.stable === false, fields, fontsAdded, fontsRemoved } : null
}

/** Items that differ from the baseline, in display order */
export function diffBaseline(fp: Fingerprint, base: Baseline): ItemDiff[] {
  const byId = new Map(base.items.map((it) => [it.id, it]))
  return fp.items.map((it) => diffItem(it, byId.get(it.id))).filter((d): d is ItemDiff => d !== null)
}
