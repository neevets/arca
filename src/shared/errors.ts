export type ErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'BUSINESS_RULE'
  | 'LOCKED'
  | 'WRONG_PASSWORD'
  | 'CANCELLED'
  | 'INTERNAL'

export interface SerializedError {
  code: ErrorCode
  message: string
  details?: Record<string, string>
}

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: SerializedError }
