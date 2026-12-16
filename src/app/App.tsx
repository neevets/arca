import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionStatus } from '@shared/contracts/system'
import { ConfirmHost } from '@/components/ui/confirm'
import { Toaster } from '@/components/toaster'
import { call, errorMessage } from '@/lib/api'
import { useIsDark } from '@/lib/data'
import { deriveAccent } from '@shared/accent'
import { useUi } from '@/lib/store'
import { useUpdateWatcher } from '@/lib/updates'
import { Onboarding } from './Onboarding'
import { Shell } from './Shell'
import { Unlock } from './Unlock'

export function App() {
  const isDark = useIsDark()
  const setCurrency = useUi((s) => s.setCurrency)
  const setLocked = useUi((s) => s.setLocked)
  const accent = useUi((s) => s.accent)
  const firstReady = useRef(true)
  const [status, setStatus] = useState<SessionStatus | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  useUpdateWatcher()

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark)
  }, [isDark])

  useEffect(() => {
    const shades = deriveAccent(accent, isDark)
    const root = document.documentElement.style
    root.setProperty('--brand-soft', shades.soft)
    root.setProperty('--brand', shades.mark)
    root.setProperty('--brand-ink', shades.ink)
  }, [accent, isDark])

  const refresh = useCallback(async () => {
    try {
      const s = await call('session.status')
      if (s.state === 'ready') {
        setCurrency((await call('settings.get')).currency)
        // With a PIN set, the app starts with the screen locked.
        if (firstReady.current && s.pinEnabled) setLocked(true)
        firstReady.current = false
        // The browser version keeps its copy in Google Drive up to date, if connected.
        if (import.meta.env.MODE === 'web') {
          void import('@/web/cloudSync').then((m) => m.startCloudSync())
        }
      }
      setStatus(s)
    } catch (err) {
      setFatal(errorMessage(err))
    }
  }, [setCurrency, setLocked])

  useEffect(() => {
    // Asynchronous initial load: the state updates when the engine answers.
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
