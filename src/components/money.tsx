import { forwardRef, useState, type InputHTMLAttributes } from 'react'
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

/** Campo de importe: se escribe como texto (12,50) y se convierte a céntimos sin decimales flotantes. */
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

/** Estado de un campo de dinero con validación. */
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
  return (
    <span
      className={cn(
        'num whitespace-nowrap',
        tone === 'auto' && cents > 0 && signed && 'text-positive',
        tone === 'auto' && cents < 0 && !signed && 'text-danger',
        className,
      )}
    >
      {fmt(cents, { signed })}
    </span>
  )
}
