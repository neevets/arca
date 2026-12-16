import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionStatus } from '@shared/contracts/system'
import { ConfirmHost } from '@/components/ui/confirm'
import { Toaster } from '@/components/toaster'
import { call, errorMessage } from '@/lib/api'
import { useIsDark } from '@/lib/data'
import { useUi } from '@/lib/store'
import { Onboarding } from './Onboarding'
import { Shell } from './Shell'
import { Unlock } from './Unlock'

export function App() {
  const isDark = useIsDark()
  const setCurrency = useUi((s) => s.setCurrency)
  const setLocked = useUi((s) => s.setLocked)
  const firstReady = useRef(true)
  const [status, setStatus] = useState<SessionStatus | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
  }, [isDark])

  const refresh = useCallback(async () => {
    try {
      const s = await call('session.status')
      if (s.state === 'ready') {
        setCurrency((await call('settings.get')).currency)
        // Con PIN activado, la app arranca con la pantalla bloqueada.
        if (firstReady.current && s.pinEnabled) setLocked(true)
        firstReady.current = false
      }
      setStatus(s)
    } catch (err) {
      setFatal(errorMessage(err))
    }
  }, [setCurrency, setLocked])

  useEffect(() => {
    // Carga inicial asíncrona: el estado se actualiza cuando responde el proceso principal.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh()
  }, [refresh])

  let content
  if (fatal) content = <p className="text-danger p-10">{fatal}</p>
  else if (!status) content = null
  else if (status.state === 'locked') content = <Unlock onUnlocked={refresh} />
  else if (!status.onboardingCompleted) content = <Onboarding onDone={refresh} />
  else content = <Shell status={status} onStatusChange={refresh} />

  return (
    <>
      {content}
      <ConfirmHost />
      <Toaster />
    </>
  )
}
