import type { IpcResult } from '../shared/errors'
import type { Channel, Input, Output } from '../shared/ipc/contract'

declare global {
  interface Window {
    arca: { readonly [C in Channel]: (input: Input<C>) => Promise<IpcResult<Output<C>>> }
  }
}

export {}
