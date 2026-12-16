import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import type { IpcResult, SerializedError } from '@shared/errors'
import { CHANNELS } from '@shared/ipc/channels'
import { contract, type Channel, type Output, type ParsedInput } from '@shared/ipc/contract'
import { AppError } from '../errors'

export interface HandlerMeta {
  sender: WebContents
  window: BrowserWindow | null
}

export type Handler<C extends Channel> = (
  input: ParsedInput<C>,
  meta: HandlerMeta,
) => Output<C> | Promise<Output<C>>

export type Registrar = <C extends Channel>(channel: C, handler: Handler<C>) => void

export function toSerializedError(err: unknown): SerializedError {
  if (err instanceof AppError) return err.toJSON()
  if (err instanceof Error && /constraint failed/i.test(err.message)) {
    console.error('[ipc] restricción de la base de datos:', err.message)
    return { code: 'VALIDATION', message: 'Los datos no son válidos para guardarse.' }
  }
  console.error('[ipc] error inesperado:', err)
  return { code: 'INTERNAL', message: 'Ha ocurrido un error inesperado. Inténtalo de nuevo.' }
}

/**
 * Registra handlers IPC con tres garantías:
 *  1. Solo se aceptan mensajes del frame principal de la propia aplicación.
 *  2. Toda entrada se valida con su esquema Zod antes de llegar al handler.
 *  3. Los errores se devuelven con un formato uniforme y sin detalles internos.
 */
export function createRegistrar(isTrustedUrl: (url: string) => boolean) {
  const registered = new Set<Channel>()

  const handle: Registrar = (channel, handler) => {
    if (registered.has(channel)) throw new Error(`Canal IPC duplicado: ${channel}`)
    registered.add(channel)
    ipcMain.handle(channel, async (event, raw: unknown): Promise<IpcResult<unknown>> => {
      const frame = event.senderFrame
      if (!frame || frame !== event.sender.mainFrame || !isTrustedUrl(frame.url)) {
        console.error(`[ipc] mensaje rechazado en ${channel} desde ${frame?.url ?? 'desconocido'}`)
        return { ok: false, error: { code: 'INTERNAL', message: 'Origen no permitido.' } }
      }
      const parsed = contract[channel].input.safeParse(raw)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        const details: Record<string, string> = {}
        for (const i of parsed.error.issues) details[i.path.join('.') || '_'] = i.message
        return {
          ok: false,
          error: { code: 'VALIDATION', message: issue?.message ?? 'Datos no válidos.', details },
        }
      }
      try {
        const data = await handler(parsed.data as ParsedInput<typeof channel>, {
          sender: event.sender,
          window: BrowserWindow.fromWebContents(event.sender),
        })
        return { ok: true, data }
      } catch (err) {
        return { ok: false, error: toSerializedError(err) }
      }
    })
  }

  /** Comprueba al arrancar que todos los canales del contrato tienen handler. */
  const assertComplete = (): void => {
    const missing = CHANNELS.filter((c) => !registered.has(c))
    if (missing.length) throw new Error(`Canales IPC sin handler: ${missing.join(', ')}`)
  }

  return { handle, assertComplete }
}
