// Runs the engine off the page's thread. SQLite keeps the database in OPFS through its own
// VFS; the few other files the engine keeps (the keystore) are saved here, one OPFS file
// per path, in the order they change.

import init, { open, type Engine } from '@web-engine'
import type { WorkerRequest, WorkerResponse } from './protocol'

declare const self: DedicatedWorkerGlobalScope
declare const __ARCA_VERSION__: string

const FILES_DIR = '.arca-files'

async function filesDir(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle(FILES_DIR, { create: true })
}

async function loadSaved(): Promise<[string, Uint8Array][]> {
  const dir = await filesDir()
  const saved: [string, Uint8Array][] = []
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== 'file') continue
    const file = await (handle as FileSystemFileHandle).getFile()
    saved.push([decodeURIComponent(name), new Uint8Array(await file.arrayBuffer())])
  }
  return saved
}

let writes: Promise<void> = Promise.resolve()

function save(path: string, bytes: Uint8Array | null): void {
  const copy = bytes ? bytes.slice() : null
  writes = writes
    .then(async () => {
      const dir = await filesDir()
      const name = encodeURIComponent(path)
      if (!copy) {
        await dir.removeEntry(name).catch(() => undefined)
        return
      }
      const handle = await dir.getFileHandle(name, { create: true })
      const access = await handle.createSyncAccessHandle()
      try {
        access.truncate(0)
        access.write(copy, { at: 0 })
        access.flush()
      } finally {
        access.close()
      }
    })
    .catch((err: unknown) => console.error('Arca could not save a file', err))
}

type Failure = Extract<WorkerResponse, { failure: string }>['failure']

async function start(): Promise<Engine | Failure> {
  if (!('storage' in navigator) || typeof navigator.storage.getDirectory !== 'function') {
    return 'UNSUPPORTED'
  }
  try {
    await init()
    const engine = await open(await loadSaved(), save, __ARCA_VERSION__)
    setInterval(() => engine.tick(), 60_000)
    return engine
  } catch (err) {
    console.error('Arca could not open its data', err)
    return String(err).startsWith('IN_USE') ? 'IN_USE' : 'STORAGE'
  }
}

const ready = start()

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, channel, input, picked } = event.data
  const engine = await ready
  let response: WorkerResponse
  if (typeof engine === 'string') {
    response = { id, failure: engine }
  } else {
    response = { id, ...engine.dispatch(channel, input, picked) }
    // A reply only goes out once the files it changed are saved.
    await writes
  }
  const transfer = 'downloads' in response ? response.downloads.map((f) => f.bytes.buffer) : []
  self.postMessage(response, transfer as Transferable[])
}
