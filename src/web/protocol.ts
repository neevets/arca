import type { DispatchResult, EngineFile } from '@web-engine'

/** A call from the page to the engine worker. */
export interface WorkerRequest {
  id: number
  channel: string
  input: string
  picked: EngineFile[]
}

/** The worker's answer: the engine's result, or why the engine could not open. */
export type WorkerResponse =
  ({ id: number } & DispatchResult) | { id: number; failure: 'IN_USE' | 'STORAGE' | 'UNSUPPORTED' }
