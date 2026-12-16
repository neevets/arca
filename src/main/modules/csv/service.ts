import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import type { CsvImportResult, CsvPreview, csvImportInput } from '@shared/contracts/files'
import type { transactionFilters } from '@shared/contracts/transactions'
import { centsToInput, parseMoney } from '@shared/money'
import type { Ctx } from '../../core/context'
import { AppError, notFound } from '../../core/errors'
import type { AccountsService } from '../accounts/service'
import type { CategoriesService } from '../categories/service'
import type { TransactionsRepository } from '../transactions/repository'
import type { TransactionsService } from '../transactions/service'
import { parseCsv, parseDate, suggestDateFormat, suggestMapping, toCsv } from './csv'

const KIND_LABEL = {
  opening: 'Saldo inicial',
  income: 'Ingreso',
  expense: 'Gasto',
  transfer: 'Transferencia',
  adjustment: 'Ajuste',
} as const
const MAX_ROWS = 20_000
const TOKEN_TTL_MS = 30 * 60_000

interface Pending {
  fileName: string
  rows: string[][]
  expires: number
}

export class CsvService {
  private pending = new Map<string, Pending>()

  constructor(
    private readonly ctx: Ctx,
    private readonly transactions: TransactionsService,
    private readonly transactionsRepo: TransactionsRepository,
    private readonly accounts: AccountsService,
    private readonly categories: CategoriesService,
  ) {}

  exportTransactions(filters: Omit<z.infer<typeof transactionFilters>, 'limit' | 'offset'>): {
    csv: string
    count: number
  } {
    const items = this.transactions.list({ ...filters, limit: MAX_ROWS, offset: 0 }).items
    const rows = [['Fecha', 'Descripción', 'Categoría', 'Cuenta', 'Tipo', 'Importe', 'Notas']]
    for (const t of items) {
      rows.push([
        t.date.split('-').reverse().join('/'),
        t.description,
        t.categoryName ?? '',
        t.accountName,
        KIND_LABEL[t.kind],
        centsToInput(t.amountCents),
        t.notes ?? '',
      ])
    }
    return { csv: toCsv(rows, [5]), count: items.length }
  }

  preview(fileName: string, text: string): CsvPreview {
    const { rows, delimiter } = parseCsv(text)
    if (rows.length === 0) throw new AppError('VALIDATION', 'El archivo está vacío.')
    if (rows.length > MAX_ROWS)
      throw new AppError('VALIDATION', `El archivo tiene demasiadas filas (máximo ${MAX_ROWS}).`)
    const now = Date.now()
    for (const [k, v] of this.pending) if (v.expires < now) this.pending.delete(k)
    const token = randomUUID()
    this.pending.set(token, { fileName, rows, expires: now + TOKEN_TTL_MS })
    const headers = rows[0] ?? []
    const mapping = suggestMapping(headers)
    const dateSamples = rows.slice(1, 30).map((r) => r[mapping.date ?? 0] ?? '')
    return {
      token,
      fileName,
      headers,
      rows: rows.slice(0, 21),
      totalRows: rows.length,
      delimiter,
      suggestedMapping: mapping,
      suggestedDateFormat: suggestDateFormat(dateSamples),
    }
  }

  /** Importa todas las filas válidas en una transacción; las inválidas se informan. */
  import(input: z.infer<typeof csvImportInput>): CsvImportResult {
    const file = this.pending.get(input.token)
    if (!file) throw notFound('el archivo a importar (vuelve a seleccionarlo)')
    const account = this.accounts.requireActive(input.accountId)
    const cats = this.categories.list()
    const findCategory = (name: string, kind: 'income' | 'expense') =>
      cats.find(
        (c) => c.kind === kind && c.name.localeCompare(name, 'es', { sensitivity: 'base' }) === 0,
      )?.id ?? null

    const existing = new Set(
      this.transactionsRepo
        .list({ accountId: account.id, limit: 1_000_000, offset: 0 })
        .map((t) => `${t.date}|${t.amountCents}|${t.description.toLowerCase()}`),
    )

    const m = input.mapping
    const cell = (row: string[], i: number | null) => (i === null ? '' : (row[i] ?? '').trim())
    const result: CsvImportResult = { imported: 0, skippedDuplicates: 0, errors: [] }
    const rows = input.hasHeader ? file.rows.slice(1) : file.rows
    const offset = input.hasHeader ? 2 : 1

    this.ctx.tx(() => {
      rows.forEach((row, i) => {
        const line = i + offset
        const date = parseDate(cell(row, m.date), input.dateFormat)
        if (!date)
          return result.errors.push({
            row: line,
            message: `Fecha no válida: «${cell(row, m.date)}»`,
          })

        let amount: number | null
        if (m.amount !== null) {
          amount = parseMoney(cell(row, m.amount))
        } else {
          const inc = cell(row, m.income) ? parseMoney(cell(row, m.income)) : 0
          const exp = cell(row, m.expense) ? parseMoney(cell(row, m.expense)) : 0
          amount = inc === null || exp === null ? null : Math.abs(inc ?? 0) - Math.abs(exp ?? 0)
        }
        if (amount === null || amount === 0)
          return result.errors.push({ row: line, message: 'Importe no válido o cero.' })

        const description = cell(row, m.description).slice(0, 200)
        const key = `${date}|${amount}|${description.toLowerCase()}`
        if (input.skipDuplicates && existing.has(key)) {
          result.skippedDuplicates++
          return
        }
        const kind = amount > 0 ? 'income' : 'expense'
        const categoryName = cell(row, m.category)
        this.transactionsRepo.insert({
          accountId: account.id,
          kind,
          amountCents: amount,
          date,
          categoryId: categoryName ? findCategory(categoryName, kind) : null,
          description,
          notes: cell(row, m.notes).slice(0, 2000) || null,
        })
        existing.add(key)
        result.imported++
      })
    })
    this.pending.delete(input.token)
    return result
  }
}
