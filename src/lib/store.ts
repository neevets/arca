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

export interface Toast {
  id: number
  message: string
  tone: 'success' | 'error' | 'warning'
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
  toast(message: string, tone?: Toast['tone']): void
  dismissToast(id: number): void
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
  toast: (message, tone = 'success') => {
    const id = ++toastId
    // A repeated toast replaces the previous one and no more than three pile up.
    const rest = get().toasts.filter((t) => t.message !== message || t.tone !== tone)
    set({ toasts: [...rest, { id, message, tone }].slice(-3) })
    setTimeout(() => get().dismissToast(id), tone === 'error' ? 7000 : 4500)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  setLocked: (locked) => set({ locked }),
  setCurrency: (currency) => set({ currency }),
}))
