import { Check } from 'lucide-react'
import { COLORS, ICONS, type ColorName, type IconName } from '@shared/contracts/define'
import { cn } from '@/lib/utils'
import { COLOR_HEX, ICON_COMPONENTS } from './visuals'

const COLOR_NAME: Record<ColorName, string> = {
  slate: 'Gris',
  red: 'Rojo',
  orange: 'Naranja',
  amber: 'Ámbar',
  lime: 'Lima',
  emerald: 'Verde',
  teal: 'Verde azulado',
  sky: 'Celeste',
  blue: 'Azul',
  indigo: 'Añil',
  violet: 'Violeta',
  pink: 'Rosa',
}

export function ColorPicker({
  value,
  onChange,
}: {
  value: ColorName
  onChange(c: ColorName): void
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">Color</legend>
      <div className="flex flex-wrap gap-2">
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={value === c}
            aria-label={COLOR_NAME[c]}
            title={COLOR_NAME[c]}
            onClick={() => onChange(c)}
            className={cn(
              'ring-offset-surface flex size-8 items-center justify-center rounded-full ring-offset-2',
              value === c && 'ring-foreground ring-2',
            )}
            style={{ backgroundColor: `light-dark(${COLOR_HEX[c].light}, ${COLOR_HEX[c].dark})` }}
          >
            {value === c && <Check className="size-4 text-white dark:text-black" aria-hidden />}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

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
                value === i && 'border-primary bg-primary-soft text-primary',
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
