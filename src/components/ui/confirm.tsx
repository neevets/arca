import { AlertDialog as A } from 'radix-ui'
import { create } from 'zustand'
import { Button } from './button'

interface ConfirmRequest {
  title: string
  message: string
  confirmLabel: string
  tone: 'danger' | 'primary'
  resolve(ok: boolean): void
}

const useConfirmStore = create<{
  request: ConfirmRequest | null
  set(r: ConfirmRequest | null): void
}>((set) => ({
  request: null,
  set: (request) => set({ request }),
}))

/** Asks for confirmation before an action. Returns true if the user accepts. */
export function confirm(opts: {
  title: string
  message: string
  confirmLabel: string
  tone?: 'danger' | 'primary'
}): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmStore.getState().set({ tone: 'danger', ...opts, resolve })
  })
}

export function ConfirmHost() {
  const { request, set } = useConfirmStore()
  const close = (ok: boolean) => {
    request?.resolve(ok)
    set(null)
  }
  return (
    <A.Root open={request !== null} onOpenChange={(open) => !open && close(false)}>
      <A.Portal>
        <A.Overlay className="animate-fade-in fixed inset-0 z-50 bg-black/40" />
        <A.Content className="bg-surface animate-pop-in fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border p-6 shadow-2xl">
          <A.Title className="text-lg font-semibold">{request?.title}</A.Title>
          <A.Description className="text-muted-foreground mt-2 text-base">
            {request?.message}
          </A.Description>
          <div className="mt-6 flex justify-end gap-2">
            <A.Cancel asChild>
              <Button variant="secondary">Cancelar</Button>
            </A.Cancel>
            <A.Action asChild>
              <Button
                variant={request?.tone === 'primary' ? 'primary' : 'danger'}
                onClick={() => close(true)}
              >
                {request?.confirmLabel}
              </Button>
            </A.Action>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  )
}
