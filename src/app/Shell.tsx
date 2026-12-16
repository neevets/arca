import {
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  Gauge,
  HandCoins,
  LayoutDashboard,
  Lock,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  Sun,
  Target,
  Umbrella,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import type { SessionStatus } from '@shared/contracts/system'
import { Dialog } from '@/components/ui/dialog'
import { useIsDark } from '@/lib/data'
import { useUi, type Page } from '@/lib/store'
import { cn } from '@/lib/utils'
import { AccountsPage } from '@/features/accounts/AccountsPage'
import { BillsPage } from '@/features/bills/BillsPage'
import { BudgetsPage } from '@/features/budgets/BudgetsPage'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { DebtsPage } from '@/features/debts/DebtsPage'
import { EmergencyPage } from '@/features/emergency/EmergencyPage'
import { GoalsPage } from '@/features/goals/GoalsPage'
import { ReportsPage } from '@/features/reports/ReportsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { MovementForm } from '@/features/transactions/MovementForm'
import { TransactionsPage } from '@/features/transactions/TransactionsPage'
import { PinLock, useAutoLock } from './PinLock'

const NAV: { page: Page; label: string; icon: LucideIcon }[][] = [
  [
    { page: 'dashboard', label: 'Resumen', icon: LayoutDashboard },
    { page: 'transactions', label: 'Movimientos', icon: ArrowLeftRight },
    { page: 'accounts', label: 'Cuentas', icon: Wallet },
    { page: 'budgets', label: 'Presupuestos', icon: Gauge },
  ],
  [
    { page: 'emergency', label: 'Fondo de emergencia', icon: Umbrella },
    { page: 'goals', label: 'Objetivos', icon: Target },
    { page: 'bills', label: 'Facturas y recibos', icon: CalendarClock },
    { page: 'debts', label: 'Deudas', icon: HandCoins },
    { page: 'reports', label: 'Informes', icon: BarChart3 },
  ],
]

const PAGES: Record<Page, () => ReactNode> = {
  dashboard: () => <DashboardPage />,
  transactions: () => <TransactionsPage />,
  accounts: () => <AccountsPage />,
  budgets: () => <BudgetsPage />,
  emergency: () => <EmergencyPage />,
  goals: () => <GoalsPage />,
  bills: () => <BillsPage />,
  debts: () => <DebtsPage />,
  reports: () => <ReportsPage />,
  settings: () => <SettingsPage />,
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

export function Shell({
  status,
  onStatusChange,
}: {
  status: SessionStatus
  onStatusChange(): void
}) {
  const {
    page,
    navigate,
    sidebarCollapsed,
    toggleSidebar,
    quickAdd,
    openQuickAdd,
    closeQuickAdd,
    locked,
    setLocked,
  } = useUi()
  const isDark = useIsDark()
  const setTheme = useUi((s) => s.setTheme)

  useAutoLock(status.pinEnabled ? status.autoLockMinutes : 0)

  // Atajos: N gasto, I ingreso, T transferencia.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        isTyping(e.target) ||
        document.querySelector('[role="dialog"],[role="alertdialog"]')
      )
        return
      const kind = { n: 'expense', i: 'income', t: 'transfer' }[e.key.toLowerCase()] as
        'expense' | 'income' | 'transfer' | undefined
      if (kind) {
        e.preventDefault()
        openQuickAdd(kind)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openQuickAdd])

  if (locked) return <PinLock userName={status.userName} onUnlocked={() => setLocked(false)} />

  const navItem = (item: { page: Page; label: string; icon: LucideIcon }) => {
    const Icon = item.icon
    const current = page === item.page
    return (
      <li key={item.page}>
        <button
          onClick={() => navigate(item.page)}
          aria-current={current ? 'page' : undefined}
          title={sidebarCollapsed ? item.label : undefined}
          className={cn(
            'text-muted-foreground hover:text-foreground flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[0.9375rem] transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
            current &&
              'bg-surface text-foreground font-medium shadow-[0_1px_2px_rgb(16_24_40/0.06)] ring-1 ring-black/[0.04] dark:shadow-none dark:ring-white/[0.06]',
            sidebarCollapsed && 'justify-center px-0',
          )}
        >
          <Icon className={cn('size-5 shrink-0', current && 'text-primary')} aria-hidden />
          {sidebarCollapsed ? (
            <span className="sr-only">{item.label}</span>
          ) : (
            <span className="truncate">{item.label}</span>
          )}
        </button>
      </li>
    )
  }

  return (
    <div className="flex h-full">
      <nav
        aria-label="Secciones"
        className={cn(
          'no-print bg-chrome flex shrink-0 flex-col px-3 py-4',
          sidebarCollapsed ? 'w-16 px-2' : 'w-62',
        )}
      >
        <div
          className={cn(
            'mb-5 flex items-center',
            sidebarCollapsed ? 'justify-center' : 'justify-between pl-3',
          )}
        >
          {!sidebarCollapsed && (
            <span className="flex items-center gap-2 text-[1.0625rem] font-semibold tracking-tight">
              <span
                aria-hidden
                className="bg-primary text-primary-foreground flex size-7 items-center justify-center rounded-lg text-sm"
              >
                A
              </span>
              Arca
            </span>
          )}
          <button
            onClick={toggleSidebar}
            className="text-muted-foreground hover:text-foreground rounded-md p-2 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
            aria-label={sidebarCollapsed ? 'Mostrar menú' : 'Plegar menú'}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="size-5" />
            ) : (
              <PanelLeftClose className="size-5" />
            )}
          </button>
        </div>

        <button
          onClick={() => openQuickAdd('expense')}
          title={sidebarCollapsed ? 'Anotar un movimiento (N)' : undefined}
          className={cn(
            'bg-primary text-primary-foreground hover:bg-primary-hover mb-6 flex h-11 items-center gap-2 rounded-lg font-medium shadow-[0_1px_2px_rgb(16_24_40/0.12)] transition-colors',
            sidebarCollapsed ? 'justify-center' : 'px-3',
          )}
        >
          <Plus className="size-5" aria-hidden />
          {sidebarCollapsed ? (
            <span className="sr-only">Anotar un movimiento</span>
          ) : (
            <span className="flex-1 text-left">Anotar</span>
          )}
          {!sidebarCollapsed && <kbd className="rounded bg-white/15 px-1.5 text-xs">N</kbd>}
        </button>

        <div className="flex-1 overflow-y-auto">
          {NAV.map((group, i) => (
            <ul key={i} className={cn('flex flex-col gap-0.5', i > 0 && 'mt-6')}>
              {group.map(navItem)}
            </ul>
          ))}
        </div>

        <ul className="mt-4 flex flex-col gap-0.5">
          {navItem({ page: 'settings', label: 'Ajustes', icon: Settings })}
          <li>
            <SidebarAction
              collapsed={sidebarCollapsed}
              icon={isDark ? Sun : Moon}
              label={isDark ? 'Modo claro' : 'Modo oscuro'}
              onClick={() => setTheme(isDark ? 'light' : 'dark')}
            />
          </li>
          {status.pinEnabled && (
            <li>
              <SidebarAction
                collapsed={sidebarCollapsed}
                icon={Lock}
                label="Bloquear pantalla"
                onClick={() => setLocked(true)}
              />
            </li>
          )}
        </ul>
      </nav>

      <main className="print-full bg-background my-2 mr-2 min-w-0 flex-1 overflow-y-auto rounded-2xl border shadow-[0_1px_3px_rgb(16_24_40/0.04)] print:m-0 print:rounded-none print:border-0">
        <div className="print-full mx-auto max-w-[1080px] px-12 py-10" key={page}>
          {PAGES[page]()}
        </div>
      </main>

      <Dialog
        open={quickAdd !== null}
        onOpenChange={(o) => !o && closeQuickAdd()}
        title="Anotar un movimiento"
        description="Atajos de teclado: N para un gasto, I para un ingreso y T para una transferencia. Intro guarda."
      >
        {quickAdd && <MovementForm initialKind={quickAdd} onDone={closeQuickAdd} />}
      </Dialog>
      <StatusWatcher onStatusChange={onStatusChange} />
    </div>
  )
}

function SidebarAction({
  collapsed,
  icon: Icon,
  label,
  onClick,
}: {
  collapsed: boolean
  icon: LucideIcon
  label: string
  onClick(): void
}) {
  return (
    <button
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={cn(
        'text-muted-foreground hover:text-foreground flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-[0.9375rem] transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
        collapsed && 'justify-center px-0',
      )}
    >
      <Icon className="size-5 shrink-0" aria-hidden />
      {collapsed ? <span className="sr-only">{label}</span> : <span>{label}</span>}
    </button>
  )
}

/** Reloads the session state (PIN, name…) when Settings changes it. */
function StatusWatcher({ onStatusChange }: { onStatusChange(): void }) {
  const revision = useUi((s) => s.sessionRevision)
  useEffect(() => {
    if (revision > 0) onStatusChange()
  }, [revision, onStatusChange])
  return null
}
