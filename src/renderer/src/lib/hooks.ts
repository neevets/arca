import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage } from './api'
import { useUi } from './store'

export interface QueryState<T> {
  data: T | undefined
  error: ApiError | null
  loading: boolean
}

/**
 * Carga datos del proceso principal y los recarga cuando cambia `key` o cuando
 * cualquier mutación invalida la caché (revision).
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

  // Mientras se recarga se mantienen los datos anteriores para que la pantalla no parpadee.
  return { data: state.data, error: state.error, loading: state.key !== requestKey }
}

/**
 * Ejecuta una operación que modifica datos: invalida la caché al terminar y muestra
 * el error en un aviso si falla. Devuelve undefined si hubo error.
 */
export function useMutation() {
  const invalidate = useUi((s) => s.invalidate)
  const toast = useUi((s) => s.toast)
  const [pending, setPending] = useState(false)

  const run = useCallback(
    async <T>(op: () => Promise<T>, successMessage?: string): Promise<T | undefined> => {
      setPending(true)
      try {
        const result = await op()
        invalidate()
        if (successMessage) toast(successMessage)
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

  /** Como run, pero indica si la operación terminó bien (útil para canales sin resultado). */
  const attempt = useCallback(
    async (op: () => Promise<unknown>, successMessage?: string): Promise<boolean> => {
      let ok = false
      await run(async () => {
        await op()
        ok = true
      }, successMessage)
      return ok
    },
    [run],
  )

  return { run, attempt, pending }
}
