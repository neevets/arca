import { forwardRef, useEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { centsToInput, parseMoney } from '@shared/money'
import { useMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

interface MoneyInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'size'
> {
  value: string
  onValueChange(text: string): void
  size?: 'md' | 'lg'
}

/** Amount field: typed as text (12,50) and converted to cents without floating point. */
export const MoneyInput = forwardRef<HTMLInputElement, MoneyInputProps>(
  ({ value, onValueChange, size = 'md', className, ...props }, ref) => (
    <div className="relative">
      <input
        ref={ref}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        placeholder="0,00"
        className={cn(
          'num border-input bg-surface text-foreground placeholder:text-muted-foreground/60 aria-[invalid=true]:border-danger w-full rounded-lg border pr-10 pl-3 text-right',
          size === 'lg' ? 'h-16 text-[2rem] font-semibold tracking-tight' : 'h-11 text-base',
          className,
        )}
        {...props}
      />
      <span
        aria-hidden
        className={cn(
          'text-muted-foreground pointer-events-none absolute top-1/2 right-3 -translate-y-1/2',
          size === 'lg' ? 'text-xl' : 'text-base',
        )}
      >
        €
      </span>
    </div>
  ),
)
MoneyInput.displayName = 'MoneyInput'

/** State of a money field with validation. */
export function useMoneyField(
  initialCents: number | null = null,
  opts: { allowNegative?: boolean; allowZero?: boolean } = {},
) {
  const [text, setText] = useState(initialCents === null ? '' : centsToInput(initialCents))
  const cents = parseMoney(text)
  let error: string | undefined
  if (text.trim() === '') error = 'Indica un importe.'
  else if (cents === null) error = 'Escribe un importe válido, por ejemplo 12,50.'
  else if (!opts.allowNegative && cents < 0) error = 'El importe no puede ser negativo.'
  else if (!opts.allowZero && cents === 0) error = 'El importe debe ser mayor que cero.'
  return {
    text,
    setText,
    cents,
    error,
    reset: (c: number | null = null) => setText(c === null ? '' : centsToInput(c)),
  }
}

const TWEEN_MS = 450
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * A figure that moves to its new value instead of jumping, so a change after saving
 * something is seen happening. The first value shows as is; steps stay in whole cents.
 */
export function useTweenedCents(cents: number): number {
  const [shown, setShown] = useState(cents)
  const from = useRef(cents)
  const shownRef = useRef(cents)

  useEffect(() => {
    if (cents === shownRef.current) return
    if (reducedMotion()) {
      shownRef.current = cents
      setShown(cents)
      return
    }
    from.current = shownRef.current
    const start = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / TWEEN_MS)
      const eased = 1 - (1 - t) ** 3
      const value = Math.round(from.current + (cents - from.current) * eased)
      shownRef.current = value
      setShown(value)
      if (t < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [cents])

  return shown
}

/** A money figure, such as a balance, that moves to its new value. */
export function TweenedMoney({ cents }: { cents: number }) {
  const fmt = useMoney()
  return <>{fmt(useTweenedCents(cents))}</>
}

export function Amount({
  cents,
  signed,
  className,
  tone = 'auto',
}: {
  cents: number
  signed?: boolean
  className?: string
  tone?: 'auto' | 'none'
}) {
  const fmt = useMoney()
  const shown = useTweenedCents(cents)
  return (
    <span
      className={cn(
        'num whitespace-nowrap',
        tone === 'auto' && cents > 0 && signed && 'text-positive',
        tone === 'auto' && cents < 0 && !signed && 'text-danger',
        className,
      )}
    >
      {fmt(shown, { signed })}
    </span>
  )
}
