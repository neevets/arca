import { Check } from 'lucide-react'
import { ACCENT_PRESETS } from '@shared/accent'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'

/** The secondary color: a preset or any color from the system picker. */
export function AccentPicker() {
  const accent = useUi((s) => s.accent)
  const setAccent = useUi((s) => s.setAccent)
  const isPreset = ACCENT_PRESETS.some((p) => p.hex === accent)

  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">Color de acento</legend>
      <p className="text-muted-foreground mb-3 text-sm">
        Se usa en la sección activa, el progreso y los ingresos. Arca ajusta el tono para que se lea
        bien en modo claro y oscuro.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {ACCENT_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={accent === p.hex}
            onClick={() => setAccent(p.hex)}
            className={cn(
              'flex h-9 items-center gap-2 rounded-md border pr-3 pl-2 text-sm',
              accent === p.hex ? 'border-foreground' : 'hover:bg-surface-muted',
            )}
          >
            <span
              aria-hidden
              className="flex size-5 items-center justify-center rounded-full border border-black/10"
              style={{ backgroundColor: p.hex }}
            >
              {accent === p.hex && <Check className="size-3.5 text-black/70" />}
            </span>
            {p.label}
          </button>
        ))}
        <label
          className={cn(
            'flex h-9 cursor-pointer items-center gap-2 rounded-md border pr-3 pl-2 text-sm',
            !isPreset ? 'border-foreground' : 'hover:bg-surface-muted',
            'focus-within:outline-ring focus-within:outline-2 focus-within:outline-offset-2',
          )}
        >
          <input
            type="color"
            value={accent}
            onChange={(e) => setAccent(e.target.value)}
            className="size-5 cursor-pointer rounded-full border-0 bg-transparent p-0 [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border [&::-webkit-color-swatch]:border-black/10 [&::-webkit-color-swatch-wrapper]:p-0"
          />
          Personalizado
        </label>
      </div>
    </fieldset>
  )
}
