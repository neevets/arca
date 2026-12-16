import { z } from 'zod'
import { channel, id } from './define'
import { transactionFilters } from './transactions'

export interface AttachmentDTO {
  id: number
  transactionId: number
  fileName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export const CSV_FIELDS = [
  'date',
  'description',
  'amount',
  'income',
  'expense',
  'category',
  'notes',
] as const
export type CsvField = (typeof CSV_FIELDS)[number]

export interface CsvPreview {
  token: string
  fileName: string
  headers: string[]
  rows: string[][]
  totalRows: number
  delimiter: string
  suggestedMapping: Partial<Record<CsvField, number>>
  suggestedDateFormat: 'dmy' | 'ymd' | 'mdy'
}

export interface CsvImportResult {
  imported: number
  skippedDuplicates: number
  errors: { row: number; message: string }[]
}

const columnIndex = z.number().int().min(0).max(200)

export const csvImportInput = z
  .object({
    token: z.string().uuid(),
    accountId: id,
    mapping: z.object({
      date: columnIndex,
      description: columnIndex.nullable(),
      /** Columna única con signo (negativo = gasto)… */
      amount: columnIndex.nullable(),
      /** …o dos columnas separadas de ingresos y gastos. */
      income: columnIndex.nullable(),
      expense: columnIndex.nullable(),
      category: columnIndex.nullable(),
      notes: columnIndex.nullable(),
    }),
    dateFormat: z.enum(['dmy', 'ymd', 'mdy']),
    hasHeader: z.boolean(),
    skipDuplicates: z.boolean(),
  })
  .refine(
    (v) => v.mapping.amount !== null || v.mapping.income !== null || v.mapping.expense !== null,
    {
      message: 'Indica la columna del importe.',
      path: ['mapping', 'amount'],
    },
  )

export const filesContract = {
  'attachments.list': channel<AttachmentDTO[]>()(z.object({ transactionId: id })),
  'attachments.add': channel<AttachmentDTO[]>()(z.object({ transactionId: id })),
  'attachments.open': channel<void>()(z.object({ id })),
  'attachments.saveAs': channel<{ file: string } | null>()(z.object({ id })),
  'attachments.delete': channel<void>()(z.object({ id })),
  'csv.exportTransactions': channel<{ file: string; count: number } | null>()(
    transactionFilters.omit({ limit: true, offset: true }),
  ),
  'csv.pickImport': channel<CsvPreview | null>()(z.undefined()),
  'csv.import': channel<CsvImportResult>()(csvImportInput),
} as const
