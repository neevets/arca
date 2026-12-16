import { ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react'
import type { ColorName } from '@shared/contracts/define'
import { addMonthsToMonth } from '@shared/dates'
import { formatMonth } from '@shared/format'
import { useMoney } from '@/lib/format'
import { ColorDot } from './visuals'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="mb-10 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
        {description && (
          <p className="text-muted-foreground mt-2 max-w-2xl text-base">{description}</p>
        )}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function Panel({
  title,
  action,
  children,
  className,
  padded = true,
}: {
  title?: string
  action?: ReactNode
  children: ReactNode
  className?: string
  padded?: boolean
}) {
  return (
    <section className={cn('bg-surface rounded-2xl border', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 px-6 pt-5 pb-3">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      <div className={cn(padded && 'px-6 pb-6', !title && !action && padded && 'pt-6')}>
        {children}
      </div>
    </section>
  )
}

/** Empty state that explains what to do next. */
export function EmptyState({
  icon: Icon,
  title,
  text,
  action,
  compact,
}: {
  icon: LucideIcon
  title: string
  text: string
  action?: ReactNode
  compact?: boolean
}) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'py-6' : 'py-14')}>
      <div className="bg-primary-soft text-primary mb-3 rounded-full p-3">
        <Icon className="size-6" aria-hidden />
      </div>
      <p className="text-base font-semibold">{title}</p>
      <p className="text-muted-foreground mt-1 max-w-sm text-sm">{text}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Loading() {
  return (
    <p className="text-muted-foreground py-10 text-center text-sm" role="status">
      Cargando…
    </p>
  )
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p role="alert" className="bg-danger-soft text-danger rounded-lg px-4 py-3 text-sm">
      {message}
    </p>
  )
}

/** Labelled figure: the base of the summary numbers. */
export function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  tone?: 'positive' | 'danger'
}) {
  return (
    <div className="min-w-0">
      <p className="text-muted-foreground text-sm">{label}</p>
      <p
        className={cn(
          'num mt-1.5 truncate text-[1.375rem] font-semibold tracking-[-0.01em]',
          tone === 'positive' && 'text-positive',
          tone === 'danger' && 'text-danger',
        )}
      >
        {value}
      </p>
      {hint && <p className="text-muted-foreground mt-0.5 text-xs">{hint}</p>}
    </div>
  )
}

export function MonthPicker({
  month,
  onChange,
  max,
}: {
  month: string
  onChange(m: string): void
  max?: string
}) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Mes">
      <button
        onClick={() => onChange(addMonthsToMonth(month, -1))}
        className="text-muted-foreground hover:bg-surface-muted hover:text-foreground rounded-md p-2"
        aria-label="Mes anterior"
      >
        <ChevronLeft className="size-5" />
      </button>
      <span className="min-w-36 text-center font-medium" aria-live="polite">
        {formatMonth(month)}
      </span>
      <button
        onClick={() => onChange(addMonthsToMonth(month, 1))}
        disabled={max !== undefined && month >= max}
        className="text-muted-foreground hover:bg-surface-muted hover:text-foreground rounded-md p-2 disabled:opacity-30"
        aria-label="Mes siguiente"
      >
        <ChevronRight className="size-5" />
      </button>
    </div>
  )
}

/** List of horizontal bars (a single series): split by category. */
export function CategoryBars({
  items,
  total,
  emptyText,
}: {
  items: { key: string; name: string; color: ColorName; amountCents: number; extra?: ReactNode }[]
  total: number
  emptyText: string
}) {
  const fmt = useMoney()
  if (items.length === 0) return <p className="text-muted-foreground py-6 text-sm">{emptyText}</p>
  const max = Math.max(...items.map((i) => i.amountCents), 1)
  return (
    <ul className="flex flex-col gap-3">
      {items.map((i) => (
        <li key={i.key}>
          <div className="mb-1 flex items-baseline gap-2 text-sm">
            <ColorDot color={i.color} />
            <span className="min-w-0 flex-1 truncate">{i.name}</span>
            {i.extra}
            <span className="num font-medium">{fmt(i.amountCents)}</span>
            <span className="num text-muted-foreground w-12 text-right">
              {total > 0 ? `${Math.round((i.amountCents / total) * 100)} %` : ''}
            </span>
          </div>
          <div className="bg-surface-muted h-1.5 rounded-full">
            <div
              className="bg-primary h-full rounded-full"
              style={{ width: `${(i.amountCents / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}
