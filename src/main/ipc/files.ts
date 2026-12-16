import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import {
  app,
  dialog,
  shell,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from 'electron'
import { AppError } from '../core/errors'
import type { Registrar } from '../core/ipc/handle'
import { ALLOWED_TYPES, MAX_ATTACHMENT_BYTES } from '../modules/attachments/service'
import { toCsv } from '../modules/csv/csv'
import type { Session } from '../session'

const openDialog = (window: BrowserWindow | null, o: OpenDialogOptions) =>
  window ? dialog.showOpenDialog(window, o) : dialog.showOpenDialog(o)
const saveDialog = (window: BrowserWindow | null, o: SaveDialogOptions) =>
  window ? dialog.showSaveDialog(window, o) : dialog.showSaveDialog(o)

/** Carpetas temporales con adjuntos abiertos; se borran al salir. */
const tempDirs: string[] = []
export function cleanupTempFiles(): void {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
}

// Caracteres no válidos en nombres de archivo de Windows, incluidos los de control.
// eslint-disable-next-line no-control-regex
const INVALID_FILE_CHARS = /[<>:"/\\|?*\x00-\x1f]/g

function safeFileName(name: string): string {
  return basename(name).replace(INVALID_FILE_CHARS, '_').slice(0, 150) || 'adjunto'
}

export function registerFiles(handle: Registrar, session: Session): void {
  const s = () => session.requireReady().services

  handle('attachments.list', ({ transactionId }) => s().attachments.list(transactionId))
  handle('attachments.add', async ({ transactionId }, { window }) => {
    const res = await openDialog(window, {
      title: 'Adjuntar archivos',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Tickets y documentos',
          extensions: Object.keys(ALLOWED_TYPES).map((e) => e.slice(1)),
        },
      ],
    })
    if (res.canceled || res.filePaths.length === 0) return s().attachments.list(transactionId)
    const files = res.filePaths.map((p) => {
      if (statSync(p).size > MAX_ATTACHMENT_BYTES)
        throw new AppError('VALIDATION', `«${basename(p)}» ocupa más de 10 MB.`)
      return { name: basename(p), data: readFileSync(p) }
    })
    return s().attachments.add(transactionId, files)
  })
  handle('attachments.open', async ({ id }) => {
    const { fileName, data } = s().attachments.get(id)
    const dir = mkdtempSync(join(tmpdir(), 'arca-'))
    tempDirs.push(dir)
    const file = join(dir, safeFileName(fileName))
    writeFileSync(file, data, { mode: 0o600 })
    const error = await shell.openPath(file)
    if (error) throw new AppError('INTERNAL', 'No hay ninguna aplicación para abrir este archivo.')
  })
  handle('attachments.saveAs', async ({ id }, { window }) => {
    const { fileName, data } = s().attachments.get(id)
    const res = await saveDialog(window, {
      title: 'Guardar adjunto',
      defaultPath: join(app.getPath('downloads'), safeFileName(fileName)),
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, data)
    return { file: res.filePath }
  })
  handle('attachments.delete', ({ id }) => s().attachments.delete(id))

  handle('csv.exportTransactions', async (filters, { window }) => {
    const { csv, count } = s().csv.exportTransactions(filters)
    const res = await saveDialog(window, {
      title: 'Exportar movimientos',
      defaultPath: join(
        app.getPath('documents'),
        `movimientos-${new Date().toISOString().slice(0, 10)}.csv`,
      ),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, csv, 'utf8')
    return { file: res.filePath, count }
  })
  handle('csv.pickImport', async (_i, { window }) => {
    const res = await openDialog(window, {
      title: 'Importar movimientos desde CSV',
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv', 'txt'] }],
    })
    const file = res.filePaths[0]
    if (res.canceled || !file) return null
    if (statSync(file).size > 20 * 1024 * 1024)
      throw new AppError('VALIDATION', 'El archivo es demasiado grande (máximo 20 MB).')
    const raw = readFileSync(file)
    // Los bancos españoles a veces exportan en Windows-1252 (latin1).
    const utf8 = raw.toString('utf8')
    const text = utf8.includes('�') ? new TextDecoder('windows-1252').decode(raw) : utf8
    return s().csv.preview(basename(file), text)
  })
  handle('csv.import', (input) => s().csv.import(input))

  handle('reports.overview', ({ from, to }) => s().reports.overview(from, to))
  handle('reports.exportCsv', async ({ from, to }, { window }) => {
    const rows = s().reports.toRows(s().reports.overview(from, to))
    const res = await saveDialog(window, {
      title: 'Exportar informe',
      defaultPath: join(app.getPath('documents'), `informe-${from}-a-${to}.csv`),
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    })
    if (res.canceled || !res.filePath) return null
    writeFileSync(res.filePath, toCsv(rows, [1, 2, 3, 5]), 'utf8')
    return { file: res.filePath }
  })
  handle('reports.exportPdf', async ({ suggestedName }, { sender, window }) => {
    const res = await saveDialog(window, {
      title: 'Exportar informe en PDF',
      defaultPath: join(app.getPath('documents'), `${safeFileName(suggestedName)}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    if (res.canceled || !res.filePath) return null
    const pdf = await sender.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    })
    writeFileSync(res.filePath, pdf)
    return { file: res.filePath }
  })
}
