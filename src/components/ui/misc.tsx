import { DropdownMenu as DM, Switch as S } from 'radix-ui'
import { MoreHorizontal } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'

export function Switch({
  checked,
  onCheckedChange,
  label,
  id,
}: {
  checked: boolean
  onCheckedChange(v: boolean): void
  label: string
  id?: string
}) {
  return (
    <S.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className="bg-input data-[state=checked]:bg-primary relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors"
    >
      <S.Thumb className="block size-5 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform data-[state=checked]:translate-x-[1.3rem] dark:bg-[#131316]" />
    </S.Root>
  )
}

export function Progress({
  value,
  tone = 'brand',
  label,
}: {
  value: number
  tone?: 'brand' | 'neutral' | 'warning' | 'danger'
  label: string
}) {
  const pct = Math.max(0, Math.min(100, value * 100))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className="bg-surface-muted h-1.5 w-full overflow-hidden rounded-full"
    >
      <div
        className={cn(
          'h-full rounded-full transition-[width] duration-500 ease-(--ease-out-soft)',
          tone === 'brand' && 'bg-brand',
          tone === 'neutral' && 'bg-foreground',
          (tone === 'warning' || tone === 'danger') && 'bg-danger',
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  )
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'primary'
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-px text-xs font-medium',
        (tone === 'neutral' || tone === 'primary') && 'text-muted-foreground',
        tone === 'positive' && 'border-positive/30 text-positive',
        (tone === 'warning' || tone === 'danger') && 'border-danger/30 text-danger',
      )}
    >
      {children}
    </span>
  )
}

export interface MenuAction {
  label: string
  onSelect(): void
  danger?: boolean
  hidden?: boolean
}

export function RowMenu({
  actions,
  label = 'Más acciones',
}: {
  actions: MenuAction[]
  label?: string
}) {
  return (
    <DM.Root>
      <DM.Trigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={label}>
          <MoreHorizontal />
        </Button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content
          align="end"
          sideOffset={4}
          className="bg-surface animate-pop-in z-50 min-w-48 origin-(--radix-dropdown-menu-content-transform-origin) rounded-lg border p-1 shadow-[0_8px_24px_rgb(0_0_0/0.08)]"
        >
          {actions
            .filter((a) => !a.hidden)
            .map((a) => (
              <DM.Item
                key={a.label}
                onSelect={a.onSelect}
                className={cn(
                  'data-[highlighted]:bg-surface-muted cursor-default rounded-md px-3 py-2 text-sm outline-none',
                  a.danger && 'text-danger',
                )}
              >
                {a.label}
              </DM.Item>
            ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  )
}

/** Accessible segmented control (a radio group). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T
  onChange(v: NoInfer<T>): void
  options: readonly { value: NoInfer<T>; label: string }[]
  label: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="bg-surface-muted inline-flex max-w-full overflow-x-auto rounded-md p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const idx = options.findIndex((x) => x.value === value)
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault()
              const next =
                options[(idx + (e.key === 'ArrowRight' ? 1 : options.length - 1)) % options.length]
              if (next) onChange(next.value)
            }
          }}
          tabIndex={value === o.value ? 0 : -1}
          className={cn(
            'text-muted-foreground shrink-0 rounded-[5px] px-3.5 py-1.5 text-sm font-medium whitespace-nowrap',
            value === o.value && 'bg-surface text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.08)]',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
