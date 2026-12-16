import { useId, type ReactElement, type ReactNode, cloneElement, isValidElement } from 'react'
import { cn } from '@/lib/utils'

interface FieldProps {
  label: string
  hint?: ReactNode
  error?: string | undefined
  className?: string
  children: ReactElement<{ id?: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }>
}

/** Etiqueta + control + ayuda/error, enlazados para lectores de pantalla. */
export function Field({ label, hint, error, className, children }: FieldProps) {
  const id = useId()
  const descId = `${id}-desc`
  const control = isValidElement(children)
    ? cloneElement(children, {
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': hint || error ? descId : undefined,
      })
    : children
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {control}
      {(error || hint) && (
        <p id={descId} className={cn('text-xs', error ? 'text-danger' : 'text-muted-foreground')}>
          {error ?? hint}
        </p>
      )}
    </div>
  )
}
