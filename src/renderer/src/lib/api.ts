import type { ErrorCode, SerializedError } from '@shared/errors'
import type { Channel, Input, Output } from '@shared/ipc/contract'

export class ApiError extends Error {
  readonly code: ErrorCode
  readonly details: Record<string, string> | undefined

  constructor(error: SerializedError) {
    super(error.message)
    this.name = 'ApiError'
    this.code = error.code
    this.details = error.details
  }
}

type Args<C extends Channel> = undefined extends Input<C> ? [input?: Input<C>] : [input: Input<C>]

/** Llama a un canal del proceso principal. Lanza ApiError si la operación falla. */
export async function call<C extends Channel>(channel: C, ...args: Args<C>): Promise<Output<C>> {
  const res = await window.arca[channel](args[0] as Input<C>)
  if (!res.ok) throw new ApiError(res.error)
  return res.data
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  return 'Ha ocurrido un error inesperado. Inténtalo de nuevo.'
}
