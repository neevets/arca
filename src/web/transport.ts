// The browser build's stand-in for the desktop shell: it runs the engine in a worker and
// does what the shell's native dialogs do, with the browser's own means: a file input for
// "open", downloads for "save", the print dialog for PDF and a new tab to view a file.

import type { EngineFile } from '@web-engine'
import type { WorkerRequest, WorkerResponse } from './protocol'

/** Channels that start by asking the user for files, and which ones they accept. */
const PICKS: Record<string, { accept: string; multiple: boolean }> = {
  'csv.pickImport': { accept: '.csv,.txt,text/csv,text/plain', multiple: false },
  'attachments.add': {
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.txt',
    multiple: true,
  },
  'backup.restore': { accept: '.arcabackup', multiple: false },
}

const FAILURES: Record<Extract<WorkerResponse, { failure: string }>['failure'], string> = {
  IN_USE: 'Arca ya está abierta en otra pestaña. Ciérrala y recarga esta página.',
  STORAGE:
    'El navegador no deja guardar los datos de Arca. Revisa que no estés en una ventana privada.',
  UNSUPPORTED:
    'Este navegador no puede guardar los datos de Arca. Usa una versión reciente de Chrome, Edge, Firefox o Safari.',
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  txt: 'text/plain;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
}

let worker: Worker | null = null
let nextId = 1
const waiting = new Map<number, (response: WorkerResponse) => void>()

function engine(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      waiting.get(event.data.id)?.(event.data)
      waiting.delete(event.data.id)
    }
  }
  return worker
}

function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.multiple = multiple
    input.addEventListener('change', () => resolve(Array.from(input.files ?? [])), { once: true })
    input.addEventListener('cancel', () => resolve([]), { once: true })
    input.click()
  })
}

function blobOf(file: EngineFile): Blob {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  return new Blob([file.bytes as BlobPart], { type: MIME[ext] ?? 'application/octet-stream' })
}

function download(file: EngineFile): void {
  const url = URL.createObjectURL(blobOf(file))
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function show(file: EngineFile): void {
  const url = URL.createObjectURL(blobOf(file))
  // Not `noopener`: with it window.open always returns null and a blocked tab goes unnoticed.
  const tab = window.open(url, '_blank')
  if (tab) tab.opener = null
  else download(file)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Sends one call to the engine and returns its JSON reply, as the shell's `rpc` does. */
export async function webCall(channel: string, input: unknown): Promise<unknown> {
  const pick = PICKS[channel]
  let picked: EngineFile[] = []
  if (pick) {
    const files = await pickFiles(pick.accept, pick.multiple)
    picked = await Promise.all(
      files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
    )
  }
  const id = nextId++
  const request: WorkerRequest = { id, channel, input: JSON.stringify(input ?? null), picked }
  const response = await new Promise<WorkerResponse>((resolve) => {
    waiting.set(id, resolve)
    engine().postMessage(
      request,
      picked.map((f) => f.bytes.buffer as ArrayBuffer),
    )
  })
  if ('failure' in response) {
    return { ok: false, error: { code: 'INTERNAL', message: FAILURES[response.failure] } }
  }
  response.downloads.forEach(download)
  if (response.open) show(response.open)
  if (response.print) setTimeout(() => window.print(), 0)
  return JSON.parse(response.reply) as unknown
}
