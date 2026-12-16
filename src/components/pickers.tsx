import { ICONS, type IconName } from '@shared/contracts/define'
import { cn } from '@/lib/utils'
import { ICON_COMPONENTS } from './visuals'

export function IconPicker({ value, onChange }: { value: IconName; onChange(i: IconName): void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Icono</legend>
      <div className="flex flex-wrap gap-1.5">
        {ICONS.map((i) => {
          const Icon = ICON_COMPONENTS[i]
          return (
            <button
              key={i}
              type="button"
              aria-pressed={value === i}
              aria-label={`Icono ${i}`}
              onClick={() => onChange(i)}
              className={cn(
                'text-muted-foreground hover:bg-surface-muted flex size-9 items-center justify-center rounded-lg border',
                value === i && 'border-foreground text-foreground',
              )}
            >
              <Icon className="size-[18px]" aria-hidden />
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
