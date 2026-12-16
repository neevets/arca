import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage } from './api'
import { useUi, type ToastAction, type ToastOptions } from './store'

/** What to say when a change works: a message, or a message with a detail or a button. */
export type Feedback = string | ({ message: string } & ToastOptions)

export interface QueryState<T> {
  data: T | undefined
  error: ApiError | null
  loading: boolean
}

/**
 * Loads data from the engine and reloads it when `key` changes or when
 * any mutation invalidates the cache (revision).
 */
export function useQuery<T>(key: string, fetcher: () => Promise<T>): QueryState<T> {
  const revision = useUi((s) => s.revision)
  const ref = useRef(fetcher)
  useEffect(() => {
    ref.current = fetcher
  })
  const requestKey = `${key}#${revision}`
  const [state, setState] = useState<{
    key: string | null
    data: T | undefined
    error: ApiError | null
  }>({
    key: null,
    data: undefined,
    error: null,
  })

  useEffect(() => {
    let active = true
    ref.current().then(
      (data) => active && setState({ key: requestKey, data, error: null }),
      (err: unknown) =>
        active &&
        setState((s) => ({
          key: requestKey,
          data: s.data,
          error:
            err instanceof ApiError
              ? err
              : new ApiError({ code: 'INTERNAL', message: errorMessage(err) }),
        })),
    )
    return () => {
      active = false
    }
  }, [requestKey])

  // While reloading, the previous data is kept so the screen does not flicker.
  return { data: state.data, error: state.error, loading: state.key !== requestKey }
}

/**
 * A "Deshacer" button for a toast. It runs after the screen that made the change may
 * have closed, so it talks to the store directly instead of through a component.
 */
export function undoAction<T>(
  op: () => Promise<T>,
  opts: { done: string; savedKey?: (result: T) => string | null },
): ToastAction {
  return {
    label: 'Deshacer',
    run: async () => {
      const ui = useUi.getState()
      try {
        const result = await op()
        ui.invalidate()
        const key = opts.savedKey?.(result)
        if (key) ui.markSaved(key)
        ui.toast(opts.done)
      } catch (err) {
        ui.toast(errorMessage(err), 'error')
      }
    },
  }
}

/** Waits so an exit animation can play while the engine does its work. */
export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Runs an operation that changes data: invalidates the cache when done and shows
 * the error in a toast if it fails. Returns undefined on error.
 */
export function useMutation() {
  const invalidate = useUi((s) => s.invalidate)
  const toast = useUi((s) => s.toast)
  const [pending, setPending] = useState(false)

  const run = useCallback(
    async <T>(op: () => Promise<T>, success?: Feedback): Promise<T | undefined> => {
      setPending(true)
      try {
        const result = await op()
        invalidate()
        if (typeof success === 'string') toast(success)
        else if (success) toast(success.message, 'success', success)
        return result
      } catch (err) {
        toast(errorMessage(err), 'error')
        return undefined
      } finally {
        setPending(false)
      }
    },
    [invalidate, toast],
  )

  /** Like run, but tells whether the operation succeeded (for channels without a result). */
  const attempt = useCallback(
    async (op: () => Promise<unknown>, success?: Feedback): Promise<boolean> => {
      let ok = false
      await run(async () => {
        await op()
        ok = true
      }, success)
      return ok
    },
    [run],
  )

  return { run, attempt, pending }
}
