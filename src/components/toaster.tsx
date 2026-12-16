import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react'
import { useUi } from '@/lib/store'
import { cn } from '@/lib/utils'

export function Toaster() {
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  return (
    <div
      aria-live="polite"
      className="no-print pointer-events-none fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[60] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2 md:bottom-4"
    >
      {toasts.map((t) => {
        const Icon =
          t.tone === 'success' ? CheckCircle2 : t.tone === 'warning' ? AlertTriangle : XCircle
        return (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className="bg-surface pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 shadow-lg"
          >
            <Icon
              aria-hidden
              className={cn(
                'mt-0.5 size-5 shrink-0',
                t.tone === 'success' && 'text-positive',
                t.tone === 'warning' && 'text-warning',
                t.tone === 'error' && 'text-danger',
              )}
            />
            <p className="flex-1 text-sm">{t.message}</p>
            <button
              onClick={() => dismiss(t.id)}
              aria-label="Cerrar aviso"
              className="text-muted-foreground hover:text-foreground rounded p-0.5"
            >
              <X className="size-4" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
