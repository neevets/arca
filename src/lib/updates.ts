import { useEffect } from 'react'
import { call } from './api'
import { useUi } from './store'

/** How often the app looks for a new version while it stays open. */
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000
/** How often the state is read while a check or a download is running. */
const POLL_BUSY_MS = 3000

/**
 * Keeps the store's update state current. With automatic updates on, it looks for a new
 * version when the app opens and every few hours; the shell downloads it in the background
 * and installs it when the app closes.
 */
export function useUpdateWatcher() {
  const autoUpdate = useUi((s) => s.autoUpdate)
  const setUpdate = useUi((s) => s.setUpdate)
  const state = useUi((s) => s.update?.state)

  useEffect(() => {
    let active = true
    const run = () =>
      call(autoUpdate ? 'updates.check' : 'updates.status').then(
        (status) => active && setUpdate(status),
        () => undefined,
      )
    void run()
    const timer = autoUpdate ? setInterval(() => void run(), CHECK_EVERY_MS) : undefined
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [autoUpdate, setUpdate])

  useEffect(() => {
    if (state !== 'checking' && state !== 'downloading') return
    const timer = setInterval(() => {
      call('updates.status').then(setUpdate, () => undefined)
    }, POLL_BUSY_MS)
    return () => clearInterval(timer)
  }, [state, setUpdate])
}

export async function checkForUpdate(): Promise<void> {
  useUi.getState().setUpdate(await call('updates.check'))
}

/** Closes the app, installs the downloaded version and opens it again. */
export async function installUpdate(): Promise<void> {
  await call('updates.install')
}
