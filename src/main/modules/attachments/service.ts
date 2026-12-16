import { extname } from 'node:path'
import { and, desc, eq } from 'drizzle-orm'
import type { AttachmentDTO } from '@shared/contracts/files'
import type { Ctx } from '../../core/context'
import { attachments } from '../../core/db/schema'
import { AppError, notFound } from '../../core/errors'

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

export const ALLOWED_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.heic': 'image/heic',
  '.txt': 'text/plain',
}

/** Los adjuntos se guardan dentro de la base de datos: cifrados y incluidos en las copias. */
export class AttachmentsService {
  constructor(private readonly ctx: Ctx) {}

  list(transactionId: number): AttachmentDTO[] {
    return this.ctx.db
      .select({
        id: attachments.id,
        transactionId: attachments.transactionId,
        fileName: attachments.fileName,
        mimeType: attachments.mimeType,
        sizeBytes: attachments.sizeBytes,
        createdAt: attachments.createdAt,
      })
      .from(attachments)
      .where(eq(attachments.transactionId, transactionId))
      .orderBy(desc(attachments.id))
      .all()
  }

  add(transactionId: number, files: { name: string; data: Buffer }[]): AttachmentDTO[] {
    const exists = this.ctx.sqlite
      .prepare('SELECT 1 FROM transactions WHERE id = ?')
      .get(transactionId)
    if (!exists) throw notFound('el movimiento')
    for (const f of files) {
      const mime = ALLOWED_TYPES[extname(f.name).toLowerCase()]
      if (!mime)
        throw new AppError(
          'VALIDATION',
          `«${f.name}» no es un tipo de archivo admitido (PDF, imagen o texto).`,
        )
      if (f.data.length > MAX_ATTACHMENT_BYTES)
        throw new AppError('VALIDATION', `«${f.name}» ocupa más de 10 MB.`)
    }
    this.ctx.tx(() => {
      for (const f of files) {
        this.ctx.db
          .insert(attachments)
          .values({
            transactionId,
            fileName: f.name.slice(0, 200),
            mimeType: ALLOWED_TYPES[extname(f.name).toLowerCase()] as string,
            sizeBytes: f.data.length,
            data: f.data,
          })
          .run()
      }
    })
    return this.list(transactionId)
  }

  get(id: number): { fileName: string; data: Buffer } {
    const row = this.ctx.db
      .select({ fileName: attachments.fileName, data: attachments.data })
      .from(attachments)
      .where(and(eq(attachments.id, id)))
      .get()
    if (!row) throw notFound('el adjunto')
    return row
  }

  delete(id: number): void {
    this.get(id)
    this.ctx.db.delete(attachments).where(eq(attachments.id, id)).run()
  }
}
