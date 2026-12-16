// Types of the WebAssembly engine (crates/web), which `pnpm build:wasm` generates into
// src/web/pkg/. Kept by hand so the frontend type-checks without building it first.

export interface EngineFile {
  name: string
  bytes: Uint8Array
}

export interface DispatchResult {
  reply: string
  downloads: EngineFile[]
  open: EngineFile | null
  print: boolean
}

export class Engine {
  dispatch(channel: string, input: string, picked: EngineFile[]): DispatchResult
  tick(): void
}

export function open(
  saved: [string, Uint8Array][],
  save: (path: string, bytes: Uint8Array | null) => void,
  version: string,
): Promise<Engine>

export default function init(): Promise<unknown>
