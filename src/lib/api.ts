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

/**
 * Calls a channel of the engine through the shell's single `rpc` command. The engine
 * validates the channel and its payload. Throws ApiError when the operation fails.
 */
export async function call<C extends Channel>(channel: C, ...args: Args<C>): Promise<Output<C>> {
  const res = await invoke<Reply<Output<C>>>('rpc', { channel, input: args[0] ?? null })
  if (!res.ok) throw new ApiError(res.error)
  return res.data
}

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  return 'Ha ocurrido un error inesperado. Inténtalo de nuevo.'
}
