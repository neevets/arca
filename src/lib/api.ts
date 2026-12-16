import { invoke } from '@tauri-apps/api/core'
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

type Reply<T> = { ok: true; data: T } | { ok: false; error: SerializedError }

type Args<C extends Channel> = undefined extends Input<C> ? [input?: Input<C>] : [input: Input<C>]

async function send<T>(channel: Channel, input: unknown): Promise<Reply<T>> {
  // Written out (not isWeb) so the desktop build drops the browser engine entirely.
  if (import.meta.env.MODE === 'web') {
    const { webCall } = await import('@/web/transport')
    return (await webCall(channel, input)) as Reply<T>
  }
  return invoke<Reply<T>>('rpc', { channel, input })
}

/**
 * Calls a channel of the engine: through the shell's single `rpc` command on the desktop,
 * or the engine worker in the browser. The engine validates the channel and its payload.
 * Throws ApiError when the operation fails.
 */
export async function call<C extends Channel>(channel: C, ...args: Args<C>): Promise<Output<C>> {
  const res = await send<Output<C>>(channel, args[0] ?? null)
  if (!res.ok) throw new ApiError(res.error)
  return res.data
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  return 'Ha ocurrido un error inesperado. Inténtalo de nuevo.'
}
