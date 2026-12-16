import type { ErrorCode, SerializedError } from '@shared/errors'

/** Error esperado de la aplicación. El mensaje se muestra tal cual a la usuaria. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, string>,
  ) {
    super(message)
    this.name = 'AppError'
  }

  toJSON(): SerializedError {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    }
  }
}

export const notFound = (what: string): AppError =>
  new AppError('NOT_FOUND', `No se ha encontrado ${what}.`)

export const businessRule = (message: string): AppError => new AppError('BUSINESS_RULE', message)
