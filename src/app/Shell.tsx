import {
  ArrowDownToLine,
  ArrowLeftRight,
  BarChart3,
  CalendarClock,
  Gauge,
  HandCoins,
  LayoutDashboard,
  Lock,
  Menu,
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
import { useEffect, useState, type ReactNode } from 'react'
import type { SessionStatus } from '@shared/contracts/system'
import { confirm } from '@/components/ui/confirm'
import { Dialog } from '@/components/ui/dialog'
import { errorMessage } from '@/lib/api'
import { useIsDark } from '@/lib/data'
import { useUi, type Page } from '@/lib/store'
import { installUpdate } from '@/lib/updates'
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
            'text-muted-foreground hover:text-foreground hover:bg-surface-muted flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-[0.9375rem] transition-colors',
            current && 'bg-brand-soft text-foreground font-medium',
            sidebarCollapsed && 'justify-center px-0',
          )}
        >
          <Icon
            className={cn('size-[18px] shrink-0', current && 'text-brand-ink')}
            strokeWidth={1.75}
            aria-hidden
          />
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
    <div className="flex h-full max-md:flex-col">
      <nav
        aria-label="Secciones"
        className={cn(
          'no-print bg-chrome hidden shrink-0 flex-col border-r px-3 py-4 md:flex',
          sidebarCollapsed ? 'w-16 px-2' : 'w-62',
        )}
      >
        <div
          className={cn(
            'mb-4 flex h-9 items-center',
            sidebarCollapsed ? 'justify-center' : 'justify-between pl-2.5',
          )}
        >
          {!sidebarCollapsed && (
            <span className="text-[1.0625rem] font-semibold tracking-[-0.02em]">Arca</span>
          )}
          <button
            onClick={toggleSidebar}
            className="text-muted-foreground hover:text-foreground hover:bg-surface-muted rounded-md p-1.5"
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
            'bg-primary text-primary-foreground hover:bg-primary-hover mb-6 flex h-10 items-center gap-2 rounded-md text-[0.9375rem] font-medium transition-colors',
            sidebarCollapsed ? 'justify-center' : 'px-3',
          )}
        >
          <Plus className="size-[18px]" aria-hidden />
          {sidebarCollapsed ? (
            <span className="sr-only">Anotar un movimiento</span>
          ) : (
            <span className="flex-1 text-left">Anotar</span>
          )}
          {!sidebarCollapsed && (
            <kbd className="rounded border border-current/25 px-1.5 font-sans text-xs opacity-70">
              N
            </kbd>
          )}
        </button>

        <div className="flex-1 overflow-y-auto">
          {NAV.map((group, i) => (
            <ul key={i} className={cn('flex flex-col gap-0.5', i > 0 && 'mt-6')}>
              {group.map(navItem)}
            </ul>
          ))}
        </div>

        <ul className="mt-4 flex flex-col gap-0.5">
          <UpdateAction collapsed={sidebarCollapsed} />
          {navItem(SETTINGS)}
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

      <MobileTopBar />

      <main className="print-full bg-background min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div
          className="print-full animate-page-in mx-auto max-w-[1040px] px-4 pt-5 pb-28 md:px-12 md:py-10"
          key={page}
        >
          {PAGES[page]()}
        </div>
      </main>

      <MobileTabBar status={status} />

      <Dialog
        open={quickAdd !== null}
        onOpenChange={(o) => !o && closeQuickAdd()}
        title="Anotar un movimiento"
      >
        {quickAdd && <MovementForm initialKind={quickAdd} onDone={closeQuickAdd} />}
      </Dialog>
      <StatusWatcher onStatusChange={onStatusChange} />
    </div>
  )
}

/** Small screens: the app's name on top (each page has its own title below). */
function MobileTopBar() {
  return (
    <header className="no-print bg-chrome flex h-[calc(3rem+env(safe-area-inset-top))] shrink-0 items-center border-b px-4 pt-[env(safe-area-inset-top)] md:hidden">
      <span className="text-[1.0625rem] font-semibold tracking-[-0.02em]">Arca</span>
    </header>
  )
}

const SETTINGS = { page: 'settings' as Page, label: 'Ajustes', icon: Settings }

/** Phone navigation: the main sections, recording a movement in the middle and the rest under "Más". */
function MobileTabBar({ status }: { status: SessionStatus }) {
  const { page, navigate, openQuickAdd, setLocked } = useUi()
  const isDark = useIsDark()
  const setTheme = useUi((s) => s.setTheme)
  const [more, setMore] = useState(false)
  const [first, second] = NAV
  const tabs = first!.slice(0, 2)
  const tabs2 = first!.slice(3, 4)
  const rest = [first![2]!, ...second!, SETTINGS]
  const inMore = rest.some((i) => i.page === page)

  const tab = (item: { page: Page; label: string; icon: LucideIcon }) => {
    const Icon = item.icon
    const current = page === item.page
    return (
      <li key={item.page} className="flex-1">
        <button
          onClick={() => navigate(item.page)}
          aria-current={current ? 'page' : undefined}
          className={cn(
            'text-muted-foreground flex h-14 w-full flex-col items-center justify-center gap-1 text-[0.6875rem]',
            current && 'text-foreground font-medium',
          )}
        >
          <Icon
            className={cn('size-[22px]', current && 'text-brand-ink')}
            strokeWidth={1.75}
            aria-hidden
          />
          {item.label}
        </button>
      </li>
    )
  }

  const go = (p: Page) => {
    setMore(false)
    navigate(p)
  }

  return (
    <>
      <nav
        aria-label="Secciones"
        className="no-print bg-chrome fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <ul className="flex items-center">
          {tabs.map(tab)}
          <li className="flex-1">
            <button
              onClick={() => openQuickAdd('expense')}
              className="mx-auto flex h-14 w-full flex-col items-center justify-center"
            >
              <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-full shadow-sm">
                <Plus className="size-6" aria-hidden />
              </span>
              <span className="sr-only">Anotar un movimiento</span>
            </button>
          </li>
          {tabs2.map(tab)}
          <li className="flex-1">
            <button
              onClick={() => setMore(true)}
              aria-current={inMore ? 'page' : undefined}
              className={cn(
                'text-muted-foreground flex h-14 w-full flex-col items-center justify-center gap-1 text-[0.6875rem]',
                inMore && 'text-foreground font-medium',
              )}
            >
              <Menu
                className={cn('size-[22px]', inMore && 'text-brand-ink')}
                strokeWidth={1.75}
                aria-hidden
              />
              Más
            </button>
          </li>
        </ul>
      </nav>
      <Dialog open={more} onOpenChange={setMore} title="Más secciones">
        <ul className="-mx-2 flex flex-col">
          {rest.map((item) => {
            const Icon = item.icon
            const current = page === item.page
            return (
              <li key={item.page}>
                <button
                  onClick={() => go(item.page)}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'hover:bg-surface-muted flex h-12 w-full items-center gap-3 rounded-md px-2 text-left text-base',
                    current && 'bg-brand-soft font-medium',
                  )}
                >
                  <Icon
                    className={cn('text-muted-foreground size-5', current && 'text-brand-ink')}
                    strokeWidth={1.75}
                    aria-hidden
                  />
                  {item.label}
                </button>
              </li>
            )
          })}
        </ul>
        <div className="mt-3 flex flex-col gap-2 border-t pt-4">
          <MobileAction
            icon={isDark ? Sun : Moon}
            label={isDark ? 'Modo claro' : 'Modo oscuro'}
            onClick={() => setTheme(isDark ? 'light' : 'dark')}
          />
          {status.pinEnabled && (
            <MobileAction
              icon={Lock}
              label="Bloquear pantalla"
              onClick={() => {
                setMore(false)
                setLocked(true)
              }}
            />
          )}
        </div>
      </Dialog>
    </>
  )
}

function MobileAction({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon
  label: string
  onClick(): void
}) {
  return (
    <button
      onClick={onClick}
      className="hover:bg-surface-muted -mx-2 flex h-12 items-center gap-3 rounded-md px-2 text-left text-base"
    >
      <Icon className="text-muted-foreground size-5" strokeWidth={1.75} aria-hidden />
      {label}
    </button>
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
        'text-muted-foreground hover:text-foreground hover:bg-surface-muted flex h-9 w-full items-center gap-3 rounded-md px-2.5 text-left text-[0.9375rem] transition-colors',
        collapsed && 'justify-center px-0',
      )}
    >
      <Icon className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
      {collapsed ? <span className="sr-only">{label}</span> : <span>{label}</span>}
    </button>
  )
}

/** Appears once a new version is downloaded, so it can be installed without waiting to close. */
function UpdateAction({ collapsed }: { collapsed: boolean }) {
  const update = useUi((s) => s.update)
  const toast = useUi((s) => s.toast)
  if (update?.state !== 'ready') return null
  const label = 'Actualizar Arca'

  const install = async () => {
    const ok = await confirm({
      title: `¿Instalar la versión ${update.version ?? ''}?`,
      message: 'Arca se cerrará y se abrirá con la versión nueva. Tus datos no cambian.',
      confirmLabel: 'Reiniciar y actualizar',
      tone: 'primary',
    })
    if (!ok) return
    try {
      await installUpdate()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <li>
      <button
        onClick={() => void install()}
        title={collapsed ? label : undefined}
        className={cn(
          'border-brand text-foreground hover:bg-brand-soft flex h-9 w-full items-center gap-3 rounded-md border px-2.5 text-left text-[0.9375rem] font-medium transition-colors',
          collapsed && 'justify-center px-0',
        )}
      >
        <ArrowDownToLine
          className="text-brand-ink size-[18px] shrink-0"
          strokeWidth={1.75}
          aria-hidden
        />
        {collapsed ? <span className="sr-only">{label}</span> : <span>{label}</span>}
      </button>
    </li>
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
