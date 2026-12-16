import { CheckCircle2, AlertTriangle, XCircle, X } from 'lucide-react'
import { useState } from 'react'
import { useUi, type Toast } from '@/lib/store'
import { cn } from '@/lib/utils'

export function Toaster() {
  const toasts = useUi((s) => s.toasts)
  return (
    <div
      aria-live="polite"
      className="no-print pointer-events-none fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[60] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2 md:bottom-4"
    >
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  )
}

function ToastCard({ toast: t }: { toast: Toast }) {
  const dismiss = useUi((s) => s.dismissToast)
  const [acting, setActing] = useState(false)
  const Icon = t.tone === 'success' ? CheckCircle2 : t.tone === 'warning' ? AlertTriangle : XCircle

  const act = async () => {
    if (!t.action || acting) return
    setActing(true)
    dismiss(t.id)
    await t.action.run()
  }

  return (
    <div
      role={t.tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'bg-surface pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 shadow-lg',
        t.leaving ? 'animate-toast-out' : 'animate-toast-in',
      )}
    >
      <Icon
        aria-hidden
        className={cn(
          'animate-check-in mt-0.5 size-5 shrink-0',
          t.tone === 'success' && 'text-positive',
          t.tone === 'warning' && 'text-warning',
          t.tone === 'error' && 'text-danger',
        )}
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm">{t.message}</p>
        {t.detail && <p className="num text-muted-foreground line-clamp-2 text-sm">{t.detail}</p>}
      </div>
      {t.action && (
        <button
          onClick={() => void act()}
          disabled={acting}
          className="hover:bg-surface-muted -my-1 rounded-md px-2 py-1 text-sm font-semibold underline-offset-4 transition-colors"
        >
          {t.action.label}
        </button>
      )}
      <button
        onClick={() => dismiss(t.id)}
        aria-label="Cerrar aviso"
        className="text-muted-foreground hover:text-foreground rounded p-0.5"
      >
        <X className="size-4" />
      </button>
    </div>
  )
}
