import { create } from 'zustand'
import { DEFAULT_ACCENT, isHexColor } from '@shared/accent'
import type { UpdateStatus } from '@shared/contracts/system'

export type Page =
  | 'dashboard'
  | 'transactions'
  | 'accounts'
  | 'budgets'
  | 'emergency'
  | 'goals'
  | 'bills'
  | 'debts'
  | 'reports'
  | 'settings'

export type Theme = 'light' | 'dark' | 'system'
export type QuickAddKind = 'expense' | 'income' | 'transfer'

export interface ToastAction {
  label: string
  run(): void | Promise<unknown>
}

export interface ToastOptions {
  /** Second line, such as the amount and category of what was saved. */
  detail?: string
  /** One button in the toast, such as "Deshacer". */
  action?: ToastAction
}

export interface Toast extends ToastOptions {
  id: number
  message: string
  tone: 'success' | 'error' | 'warning'
  /** Playing its exit animation; removed right after. */
  leaving?: boolean
}

/** The record that was just saved, so its row can glow once where it landed. */
export interface Saved {
  /** `tx:<id>`, `transfer:<uuid>` or another screen's own key. */
  key: string
  /** Changes on every save so the same row can glow again. */
  token: number
}

interface UiState {
  page: Page
  /** Initial filter when jumping to Movements from another screen. */
  transactionsAccountId: number | null
  revision: number
  /** Changes when the session state (PIN, name, currency) must be reloaded. */
  sessionRevision: number
  sidebarCollapsed: boolean
  theme: Theme
  /** Base of the secondary color, chosen in Settings. */
  accent: string
  /** Look for new versions on start and every few hours (Settings). */
  autoUpdate: boolean
  /** Where the app's self-update stands, as the shell last reported it. */
  update: UpdateStatus | null
  quickAdd: QuickAddKind | null
  toasts: Toast[]
  saved: Saved | null
  locked: boolean
  currency: string
  navigate(page: Page, opts?: { accountId?: number | null }): void
  invalidate(): void
  refreshSession(): void
  toggleSidebar(): void
  setTheme(theme: Theme): void
  setAccent(hex: string): void
  setAutoUpdate(on: boolean): void
  setUpdate(update: UpdateStatus): void
  openQuickAdd(kind: QuickAddKind): void
  closeQuickAdd(): void
  toast(message: string, tone?: Toast['tone'], opts?: ToastOptions): void
  dismissToast(id: number): void
  markSaved(key: string): void
  setLocked(locked: boolean): void
  setCurrency(currency: string): void
}

const stored = <T extends string>(key: string, fallback: T, allowed: readonly T[]): T => {
  const v = localStorage.getItem(key)
  return v && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

function storedAccent(): string {
  const v = localStorage.getItem('arca.accent')
  return v && isHexColor(v) ? v : DEFAULT_ACCENT
}

let toastId = 0
/** Length of the toast's exit animation (styles.css, toast-out). */
const TOAST_EXIT_MS = 160
/** A little longer than the saved glow (styles.css, saved-glow). */
const SAVED_GLOW_MS = 2200

export const useUi = create<UiState>((set, get) => ({
  page: 'dashboard',
  transactionsAccountId: null,
  revision: 0,
  sessionRevision: 0,
  sidebarCollapsed: localStorage.getItem('arca.sidebar') === 'collapsed',
  theme: stored<Theme>('arca.theme', 'system', ['light', 'dark', 'system']),
  accent: storedAccent(),
  autoUpdate: localStorage.getItem('arca.autoUpdate') !== 'off',
  update: null,
  quickAdd: null,
  toasts: [],
  saved: null,
  locked: false,
  currency: 'EUR',
  navigate: (page, opts) => set({ page, transactionsAccountId: opts?.accountId ?? null }),
  invalidate: () => set({ revision: get().revision + 1 }),
  refreshSession: () => set({ sessionRevision: get().sessionRevision + 1 }),
  toggleSidebar: () => {
    const sidebarCollapsed = !get().sidebarCollapsed
    localStorage.setItem('arca.sidebar', sidebarCollapsed ? 'collapsed' : 'expanded')
    set({ sidebarCollapsed })
  },
  setTheme: (theme) => {
    localStorage.setItem('arca.theme', theme)
    set({ theme })
  },
  setAccent: (hex) => {
    if (!isHexColor(hex)) return
    const accent = hex.toLowerCase()
    localStorage.setItem('arca.accent', accent)
    set({ accent })
  },
  setAutoUpdate: (autoUpdate) => {
    localStorage.setItem('arca.autoUpdate', autoUpdate ? 'on' : 'off')
    set({ autoUpdate })
  },
  setUpdate: (update) => set({ update }),
  openQuickAdd: (quickAdd) => set({ quickAdd }),
  closeQuickAdd: () => set({ quickAdd: null }),
  toast: (message, tone = 'success', opts = {}) => {
    const id = ++toastId
    // Only the latest change can be undone: an older "Deshacer" would act on data that
    // has changed since, so its toast goes.
    if (opts.action) for (const t of get().toasts) if (t.action) get().dismissToast(t.id)
    // A repeated toast replaces the previous one and no more than three pile up.
    const rest = get().toasts.filter((t) => t.message !== message || t.tone !== tone)
    set({ toasts: [...rest, { id, message, tone, ...opts }].slice(-3) })
    // A toast with a button stays longer, so there is time to press it.
    setTimeout(() => get().dismissToast(id), tone === 'error' || opts.action ? 7000 : 4500)
  },
  dismissToast: (id) => {
    const toast = get().toasts.find((t) => t.id === id)
    if (!toast || toast.leaving) return
    set({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, leaving: true } : t)) })
    setTimeout(() => set({ toasts: get().toasts.filter((t) => t.id !== id) }), TOAST_EXIT_MS)
  },
  markSaved: (key) => {
    const token = (get().saved?.token ?? 0) + 1
    set({ saved: { key, token } })
    // Once the glow is over the row goes back to normal, so it doesn't glow again later.
    setTimeout(() => get().saved?.token === token && set({ saved: null }), SAVED_GLOW_MS)
  },
  setLocked: (locked) => set({ locked }),
  setCurrency: (currency) => set({ currency }),
}))
